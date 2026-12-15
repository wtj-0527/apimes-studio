import { createServer, type IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z, ZodError } from 'zod'
import {
  CONNECTOR_LIMITS,
  CONNECTOR_PATHS,
  ConnectorDeliverySchema,
  ConnectorHelloRequestSchema,
  ConnectorPollRequestSchema,
  ConnectorAcksRequestSchema
} from '@apimes-cloud/connector-contract'
import type { Outbox, Owner } from './outbox.js'

class Quota {
  private counts = new Map<string, number>()
  private until = 0
  allow(key: string, max: number) {
    if (Date.now() >= this.until) {
      this.counts.clear()
      this.until = Date.now() + 60000
    }
    const n = this.counts.get(key) ?? 0
    if (n >= max || (!n && this.counts.size >= 50000)) {
      return false
    }
    this.counts.set(key, n + 1)
    return true
  }
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > CONNECTOR_LIMITS.maxRequestBytes) {
      throw new RangeError('request too large')
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown
}
const identity = z.object({
  sub: z.string().regex(/^[1-9]\d*$/),
  mid: z.uuidv4(),
  purpose: z.literal('connector-host'),
  exp: z.number().int(),
  iat: z.number().int(),
  aud: z.literal('apimes-connector')
})
export function connector(db: Outbox, issuer: string, keys: JWTVerifyGetKey) {
  const quota = new Quota()
  const waiting = new Map<string, () => void>()
  const sweep = setInterval(() => db.sweep(Date.now()), 60000)
  sweep.unref()
  const server = createServer(async (req, res) => {
    function send(status: number, value?: unknown) {
      if (res.destroyed) {
        return
      }
      console.info('connector', status)
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    try {
      const addr = req.socket.remoteAddress
      const header = req.headers['x-real-ip']
      const ip =
        addr === '127.0.0.1' &&
        process.env.CONNECTOR_TRUST_PROXY === '1' &&
        typeof header === 'string' &&
        isIP(header)
          ? header
          : addr
      if (!ip || !quota.allow(`ip:${ip}`, 600)) {
        return send(429)
      }
      const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
      if (!token) {
        return send(401)
      }
      const claims = await jwtVerify(token, keys, {
        algorithms: ['ES256'],
        issuer,
        audience: 'apimes-connector',
        maxTokenAge: 300
      })
        .then(({ payload }) => identity.parse(payload))
        .catch(() => null)
      if (!claims || claims.exp - claims.iat > 300) {
        return send(401)
      }
      const owner: Owner = [claims.sub, claims.mid]
      if (!quota.allow(`account:${claims.sub}`, 240)) {
        return send(429)
      }
      const key = owner.join(':')
      const path = req.url
      if (req.method === 'PUT' && path === CONNECTOR_PATHS.hello) {
        const h = ConnectorHelloRequestSchema.parse(await body(req))
        if (h.contract !== 1 || h.botPages) {
          return send(400, { error: 'unsupported' })
        }
        const helloRev = db.hello(owner, h)
        waiting.get(key)?.()
        console.info('hello', helloRev)
        return send(200, { helloRev, features: [] })
      }
      if (req.method !== 'POST') {
        return send(404)
      }
      if (path === CONNECTOR_PATHS.acks) {
        const q = ConnectorAcksRequestSchema.parse(await body(req))
        if (!db.ack(owner, q, Date.now())) {
          return send(409, { error: 'hello_required' })
        }
        console.info(
          'acks',
          q.acks.map((a) => a.step)
        )
        return send(204)
      }
      if (
        path === '/internal/test/enqueue' &&
        process.env.NODE_ENV === 'test' &&
        addr === '127.0.0.1' &&
        !process.env.CONNECTOR_TRUST_PROXY
      ) {
        const result = db.enqueue(owner, ConnectorDeliverySchema.parse(await body(req)), Date.now())
        if (result === 'queued') {
          waiting.get(key)?.()
        }
        return send(result === 'full' ? 429 : result === 'invalid' ? 400 : 200, { result })
      }
      if (path !== CONNECTOR_PATHS.poll) {
        return send(404)
      }
      const q = ConnectorPollRequestSchema.parse(await body(req))
      const deadline = Math.min(
        Date.now() + Math.min(q.holdMs ?? 65000, 65000),
        claims.exp * 1000 - 500
      )
      if (waiting.has(key)) {
        return send(429)
      }
      while (!res.destroyed) {
        const now = Date.now()
        if (now >= claims.exp * 1000) {
          return send(401)
        }
        const r = db.poll(owner, q.helloRev, now)
        if (!r) {
          return send(409, { error: 'hello_required' })
        }
        if (r.deliveries.length || r.unsettled?.length || now >= deadline) {
          console.info('poll', r.deliveries.length)
          return send(200, { v: 1, serverNow: now, holdMs: 65000, ...r })
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(finish, Math.min(deadline - now, 30000))
          function finish() {
            clearTimeout(timer)
            res.off('close', finish)
            waiting.delete(key)
            resolve()
          }
          waiting.set(key, finish)
          res.once('close', finish)
        })
      }
    } catch (error) {
      if (error instanceof RangeError) {
        return send(413)
      }
      if (error instanceof SyntaxError || error instanceof ZodError) {
        return send(400)
      }
      send(500)
    }
  })
  server.on('close', () => clearInterval(sweep))
  return server
}
