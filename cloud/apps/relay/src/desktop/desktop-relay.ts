import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { JWTVerifyGetKey } from 'jose'
import { WebSocketServer, type WebSocket } from 'ws'
import type { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'
import { binding, verifyDesktopLease } from './desktop-auth.js'
import { DESKTOP_ADMISSION, DesktopAdmission, type DesktopEntry } from './desktop-admission.js'
import { DesktopBandwidth } from './desktop-bandwidth.js'
import { desktopConsumer } from './desktop-consume.js'
import { ConnectionLog, DesktopLog, type EndReason } from './desktop-log.js'
import { desktopPairs, type Endpoint, type Pair } from './desktop-pairs.js'
import { desktopWatcher } from './desktop-watch.js'
import { DeviceLimit, postDesktop, temporary } from './desktop-report.js'
function send(ws: WebSocket, data: object) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(data))
  }
}
export function desktopRelay(
  config: RelayConfig,
  jwks: JWTVerifyGetKey,
  meter: RelayAccountMeter,
  /** A computer's connection broke off without a goodbye. */
  brokeOff: (userId: string) => void = () => {},
  paused: () => boolean = () => false
) {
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
  const bandwidth = new DesktopBandwidth(limits)
  const log = new DesktopLog(config.cellId)
  const {
    live: pairs,
    owns,
    cut,
    claim
  } = desktopPairs(
    limits.sessions,
    () => meter.maxDesktopLinksPerAccount,
    log,
    (grantId) => bandwidth.remove(grantId)
  )
  let accepted = 0
  let traffic = new Map<string, number>()
  let stopped = false
  const admission = new DesktopAdmission()
  const tick = setInterval(() => bandwidth.tick(), 10)
  tick.unref()
  const post = postDesktop.bind(null, api, continuity)
  const watcher = desktopWatcher(post, pairs, (pair: Pair, code) =>
    cut(pair, code, { reason: code === 4004 ? 'revoked' : 'suspended' })
  )
  // A pair that still lacks one side keeps the door open for it.
  const full = () =>
    pairs.size >= limits.sessions && [...pairs.values()].every((p) => p.host && p.device)
  const socketLimit =
    2 * limits.sessions + DESKTOP_ADMISSION.slots + DESKTOP_ADMISSION.returningSlots
  function admit(ws: WebSocket, entry: DesktopEntry) {
    const order = ++accepted
    const record = new ConnectionLog(log)
    const refuse = (reason: EndReason) => {
      record.refusal ??= reason
      ws.terminate()
    }
    entry.close = () => refuse('busy')
    let end: Endpoint | undefined
    let pair: Pair | undefined
    let nonce = randomBytes(32).toString('base64url')
    let previousNonce: string | undefined
    let checking = false
    let nextAuth = 0
    const consumer = desktopConsumer(post, (error, replayed) =>
      record.checkFailed(error, pair, replayed)
    )
    let verified: Awaited<ReturnType<typeof verifyDesktopLease>> | undefined
    let expiry = setTimeout(() => refuse('login_timeout'), DESKTOP_ADMISSION.proofMs)
    const fail = (reason: EndReason, received?: number) => {
      if (pair) {
        cut(pair, 4001, { ...record.cause(reason), received })
      }
      refuse(reason)
    }
    ws.once('error', () => fail('socket_error', 1006))
    ws.once('close', (code) => {
      entry.end()
      consumer.cancel()
      clearTimeout(expiry)
      if (end?.until && code === 1006 && !stopped) {
        brokeOff(end.id.sub)
      }
      if (pair) {
        cut(pair, 4001, { ...record.cause('client_closed'), received: code })
      } else {
        record.ended(code, stopped, !!requestId)
      }
    })
    let requestId: string | undefined
    // Desktop builds that acted on the earlier name, `correlated`, cannot read compressed replies.
    send(ws, { type: 'challenge', nonce, desktopResumeV2: continuity || undefined })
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
          verified = await verifyDesktopLease(msg, nonce, config, jwks).catch((error) => {
            record.checkFailed(error, pair)
            throw error
          })
          record.side ??= verified.id.side
          if (verified.proof) {
            send(ws, verified.proof.message)
            checking = false
            return
          }
        } else if (!verified.proof?.verify(msg.proof)) {
          const error = new Error('invalid proof')
          record.checkFailed(error, pair)
          throw error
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
        const companion = () => {
          const existing = pairs.get(id.grantId)
          return existing && !existing[id.side] && binding(existing.id) === binding(id)
        }
        if (!end) {
          if (paused() && !companion()) {
            throw new Error('busy')
          }
          if (!entry.prove(id.sub)) {
            throw new Error('busy')
          }
          clearTimeout(expiry)
          expiry = setTimeout(() => refuse('login_timeout'), DESKTOP_ADMISSION.checkMs)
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
            fail('ticket_unavailable')
          }
          return
        }
        record.failure = undefined
        if (until <= performance.now() || ws.readyState !== 1 || stopped) {
          throw new Error('expired')
        }
        if (!end) {
          if (paused() && !companion()) {
            throw new Error('busy')
          }
          pair = claim(id, order)
          if (!pair.host && !pair.device) {
            watcher.restart()
          }
          end = { ws, id, until, order, since: record.since, correlated: !!requestId }
          pair[id.side] = end
          entry.end()
          void watcher.watch()
        } else {
          end.until = until
        }
        clearTimeout(expiry)
        expiry = setTimeout(() => {
          if (pair) {
            const reason = record.failure ? 'ticket_unavailable' : 'lease_expired'
            if (reason === 'lease_expired' && end) {
              brokeOff(end.id.sub)
            }
            cut(pair, 4006, record.cause(reason))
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
      // A closing connection can still deliver what was already on its way.
      if (pair && !owns(pair)) {
        return
      }
      if (!binary) {
        void control(data.toString()).catch((error) => {
          const reason = record.reason(error)
          if (error instanceof DeviceLimit) {
            if (pair) {
              cut(pair, 4005, record.cause(reason))
            } else {
              record.refusal = reason
              ws.close(4005, 'desktop_account_limit')
            }
          } else if (!pair || !temporary(error)) {
            fail(reason)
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
              return cut(p, 1013, { reason: 'backlog', by: other.id.side })
            }
            other.ws.send(data)
            send(current.ws, { type: 'credit' })
            traffic.set(p.id.sub, (traffic.get(p.id.sub) ?? 0) + data.length)
          },
          data[0] === 0
        )
      ) {
        fail(other ? 'backlog' : 'protocol_error')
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
    queuedBytes: () => bandwidth.queuedBytes(),
    waiting: () => [...pairs.values()].some((p) => !p.device || !p.host),
    pendingBytes() {
      let total = 0
      for (const n of traffic.values()) {
        total += n
      }
      return total
    },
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
        cut(pair, 4001, { reason: 'shutdown' })
      }
      for (const ws of sockets.clients) {
        ws.terminate()
      }
      sockets.close()
    }
  }
}
