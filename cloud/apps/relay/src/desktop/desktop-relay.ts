import { randomBytes } from 'node:crypto'
import type { JWTVerifyGetKey } from 'jose'
import { WebSocketServer, type WebSocket } from 'ws'
import type { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'
import { binding, verifyDesktopLease, type DesktopLease } from './desktop-auth.js'
import { DesktopBandwidth } from './desktop-bandwidth.js'

import { desktopConsumer } from './desktop-consume.js'
import { DeviceLimit, DesktopReportError, postDesktop, temporary } from './desktop-report.js'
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
  let watching: AbortController | undefined
  let stopped = false
  let pending = 0
  let watchAttempt = 0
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
  async function watch() {
    if (watching || !pairs.size || stopped) {
      return
    }
    const controller = new AbortController()
    watching = controller
    const snapshot = new Map(pairs)
    try {
      const { revoked, suspended } = await post(
        'watch',
        { grants: [...snapshot.keys()].map((grantId) => ({ grantId, revision: 1 })) },
        controller.signal
      )
      if (!Array.isArray(revoked) || !Array.isArray(suspended)) {
        throw new Error('invalid watch')
      }
      watchAttempt = 0
      for (const row of [...revoked, ...suspended]) {
        const pair = snapshot.get(row.grantId)
        if (pair) {
          cut(pair, row.revision === 2 ? 4004 : 4003)
        }
      }
    } catch (error) {
      if (!controller.signal.aborted && error instanceof DesktopReportError && error.permanent) {
        for (const pair of snapshot.values()) {
          cut(pair, 4003)
        }
        watchAttempt = 0
      } else if (!controller.signal.aborted) {
        watchAttempt = Math.min(watchAttempt + 1, 6)
      }
    } finally {
      watching = undefined
      const delay = Math.min(5000, 250 * 2 ** watchAttempt) * (0.8 + Math.random() * 0.4)
      setTimeout(() => void watch(), delay).unref()
    }
  }
  function admit(ws: WebSocket) {
    pending++
    let pre = true
    const release = () => {
      if (pre) {
        pending--
        pre = false
      }
    }
    let end: Endpoint | undefined
    let pair: Pair | undefined
    let nonce = randomBytes(32).toString('base64url')
    let previousNonce: string | undefined
    let checking = false
    let nextAuth = 0
    const consumer = desktopConsumer(post)
    let verified: Awaited<ReturnType<typeof verifyDesktopLease>> | undefined
    let expiry = setTimeout(() => ws.terminate(), 8000)
    const fail = () => {
      if (pair) {
        cut(pair)
      }
      ws.terminate()
    }
    ws.once('error', fail)
    ws.once('close', () => {
      release()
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
        const until = await consumer.run(ticket, id.exp, end?.until)
        if (until === undefined) {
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
            watching?.abort()
          }
          if (binding(current.id) !== binding(id) || current[id.side]) {
            throw new Error('wrong pair')
          }
          pair = current
          end = { ws, id, until, correlated: !!requestId }
          pair[id.side] = end
          release()
          void watch()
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
        if (pre === false && nextAuth === 0 && pair?.host && pair.device) {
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
    sockets,
    admit,
    available: () => !stopped && pending < 4 && sockets.clients.size < 2 * limits.sessions + 4,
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
      watching?.abort()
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
