import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { JWTVerifyGetKey } from 'jose'
import { WebSocketServer, type WebSocket } from 'ws'
import type { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'
import { binding, verifyDesktopLease, type DesktopLease } from './desktop-auth.js'
import { DESKTOP_ADMISSION, DesktopAdmission, type DesktopEntry } from './desktop-admission.js'
import { DesktopBandwidth } from './desktop-bandwidth.js'
import { desktopConsumer } from './desktop-consume.js'
import { desktopWatcher } from './desktop-watch.js'
import { DeviceLimit, postDesktop, temporary } from './desktop-report.js'
type Endpoint = { correlated: boolean; ws: WebSocket; id: DesktopLease; until: number }
type Pair = { id: DesktopLease; host?: Endpoint; device?: Endpoint }
function send(ws: WebSocket, data: object) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data))
  }
}
export function desktopRelay(config: RelayConfig, jwks: JWTVerifyGetKey, meter: RelayAccountMeter) {
  const limits = config.desktop,
    api = config.accountReport
  if (!limits || !api || config.role !== 'combined') {
    return null
  }
  const continuity = process.env.STUDIO_DESKTOP_CONTINUITY_DISABLED !== '1'
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 16384,
    perMessageDeflate: false
  })
  const pairs = new Map<string, Pair>()
  const bandwidth = new DesktopBandwidth(limits)
  let traffic = new Map<string, number>()
  let stopped = false
  const admission = new DesktopAdmission()
  const tick = setInterval(() => bandwidth.tick(), 10)
  tick.unref()
  const post = postDesktop.bind(null, api, continuity)
  function cut(pair: Pair, code = 4001) {
    if (pairs.get(pair.id.grantId) !== pair) {
      return
    }
    pairs.delete(pair.id.grantId)
    bandwidth.remove(pair.id.grantId)
    for (const end of [pair.host, pair.device]) {
      if (end) {
        end.until = 0
        end.ws.close(code === 4006 && !end.correlated ? 4003 : code, 'desktop closed')
        setTimeout(() => end.ws.terminate(), 500).unref()
      }
    }
  }
  const watcher = desktopWatcher(post, pairs, cut)
  // A pair that still lacks one side keeps the door open for it.
  const full = () =>
    pairs.size >= limits.sessions && [...pairs.values()].every((p) => p.host && p.device)
  const socketLimit =
    2 * limits.sessions + DESKTOP_ADMISSION.slots + DESKTOP_ADMISSION.returningSlots
  function admit(ws: WebSocket, entry: DesktopEntry) {
    entry.close = () => ws.terminate()
    let end: Endpoint | undefined
    let pair: Pair | undefined
    let nonce = randomBytes(32).toString('base64url')
    let previousNonce: string | undefined
    let checking = false
    let nextAuth = 0
    const consumer = desktopConsumer(post)
    let verified: Awaited<ReturnType<typeof verifyDesktopLease>> | undefined
    let expiry = setTimeout(() => ws.terminate(), DESKTOP_ADMISSION.proofMs)
    const fail = () => {
      if (pair) {
        cut(pair)
      }
      ws.terminate()
    }
    ws.once('error', fail)
    ws.once('close', () => {
      entry.end()
      consumer.cancel()
      clearTimeout(expiry)
      if (pair) {
        cut(pair)
      }
    })
    let requestId: string | undefined
    send(ws, { type: 'challenge', nonce, correlated: continuity || undefined })
    async function control(raw: string) {
      if (raw.length > 8192) {
        throw new Error('invalid control')
      }
      const msg = JSON.parse(raw)
      // A repeated renewal can cross with an acknowledgement or arrive in a burst after a stall.
      if (end?.correlated) {
        const unready = checking || verified || consumer.recent()
        if (msg.requestId === previousNonce || (msg.requestId === nonce && unready)) {
          return
        }
        if (msg.requestId !== nonce && !verified) {
          throw new Error('invalid control')
        }
      }
      if (checking || Date.now() < nextAuth || (consumer.busy() && !end?.correlated)) {
        throw new Error('invalid control')
      }
      consumer.cancel()
      checking = true
      try {
        if (!verified) {
          requestId = continuity && msg.requestId === nonce ? nonce : undefined
          verified = await verifyDesktopLease(msg, nonce, config, jwks)
          if (verified.proof) {
            send(ws, verified.proof.message)
            checking = false
            return
          }
        } else if (!verified.proof?.verify(msg.proof)) {
          throw new Error('invalid proof')
        }
        const { id, ticket } = verified
        if (end && (id.side !== end.id.side || binding(id) !== binding(end.id))) {
          throw new Error('wrong binding')
        }
        verified = undefined
        checking = false
        // Without request ids the client waits forever, so leave it time to pair again.
        const limit = end?.correlated
          ? end.until
          : end && Math.min(end.until, performance.now() + 10000)
        if (!end) {
          if (!entry.prove(id.sub)) {
            throw new Error('busy')
          }
          clearTimeout(expiry)
          expiry = setTimeout(() => ws.terminate(), DESKTOP_ADMISSION.checkMs)
        }
        const until = await (end
          ? consumer.run(ticket, id.exp, limit)
          : admission.check(async () =>
              ws.readyState === 1 ? consumer.run(ticket, id.exp) : undefined
            ))
        if (until === undefined) {
          // A held session ends anyway. Close it while the client can still pair again.
          const ending = end && consumer.held(end.until) && end.until - performance.now() < 10000
          if (end && (!end.correlated || ending)) {
            fail()
          }
          return
        }
        if (until <= performance.now() || ws.readyState !== 1 || stopped) {
          throw new Error('expired')
        }
        if (!end) {
          let current = pairs.get(id.grantId)
          if (!current) {
            const live = [...pairs.values()]
            if (live.filter((p) => p.id.sub === id.sub).length >= meter.maxDesktopLinksPerAccount) {
              ws.close(4005, 'desktop_account_limit')
              return
            }
            if (live.length >= limits!.sessions || live.some((p) => p.id.hostId === id.hostId)) {
              throw new Error('busy')
            }
            current = { id }
            pairs.set(id.grantId, current)
            watcher.restart()
          }
          if (binding(current.id) !== binding(id) || current[id.side]) {
            throw new Error('wrong pair')
          }
          pair = current
          end = { ws, id, until, correlated: !!requestId }
          pair[id.side] = end
          entry.end()
          void watcher.watch()
        } else {
          end.until = until
        }
        clearTimeout(expiry)
        expiry = setTimeout(() => {
          if (pair) {
            cut(pair, 4006)
          }
        }, until - performance.now())
        previousNonce = requestId
        nonce = randomBytes(32).toString('base64url')
        send(ws, { type: 'leased', nonce, requestId })
        if (nextAuth === 0 && pair?.host && pair.device) {
          for (const e of [pair.host, pair.device]) {
            send(e.ws, { type: 'ready' })
          }
        }
        nextAuth = Date.now() + 1500
      } catch (error) {
        verified = undefined
        checking = false
        throw error
      }
    }
    ws.on('message', (data, binary) => {
      if (!binary) {
        void control(data.toString()).catch((error) => {
          if (error instanceof DeviceLimit) {
            if (pair) {
              cut(pair, 4005)
            } else {
              ws.close(4005, 'desktop_account_limit')
            }
          } else if (!pair || !temporary(error)) {
            fail()
          }
        })
        return
      }
      const p = pair
      const other = end?.id.side === 'host' ? p?.device : p?.host
      const current = end
      if (
        !p ||
        !current ||
        !other ||
        !Buffer.isBuffer(data) ||
        !data.length ||
        !bandwidth.enqueue(
          p.id.grantId,
          p.id.sub,
          data.length,
          () => {
            if (
              Math.min(current.until, other.until) <= performance.now() ||
              other.ws.readyState !== 1 ||
              other.ws.bufferedAmount > 131072
            ) {
              return cut(p, 1013)
            }
            other.ws.send(data)
            send(current.ws, { type: 'credit' })
            traffic.set(p.id.sub, (traffic.get(p.id.sub) ?? 0) + data.length)
          },
          data[0] === 0
        )
      ) {
        fail()
      }
    })
  }
  return {
    upgrade(
      request: [IncomingMessage, Duplex, Buffer],
      entry: DesktopEntry,
      track: (ws: WebSocket) => void,
      release: () => void
    ) {
      const drop = () => {
        entry.end()
        release()
      }
      request[1].once('close', drop)
      sockets.handleUpgrade(...request, (ws) => {
        request[1].off('close', drop)
        track(ws)
        admit(ws, entry)
      })
    },
    enter: (source: string) =>
      stopped || full() || sockets.clients.size >= socketLimit
        ? undefined
        : admission.enter(source),
    phone: (bytes: number) => bandwidth.phone(bytes),
    take() {
      const bytes = traffic
      traffic = new Map()
      const counts = new Map<string, number>()
      for (const { id, host, device } of pairs.values()) {
        if (host && device) {
          counts.set(id.sub, (counts.get(id.sub) ?? 0) + 1)
        }
      }
      return { bytes, counts }
    },
    restore(bytes: Map<string, number>) {
      for (const [id, n] of bytes) {
        traffic.set(id, (traffic.get(id) ?? 0) + n)
      }
    },
    stop() {
      stopped = true
      watcher.stop()
      clearInterval(tick)
      for (const pair of pairs.values()) {
        cut(pair)
      }
      for (const ws of sockets.clients) {
        ws.terminate()
      }
      sockets.close()
    }
  }
}
