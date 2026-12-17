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
import { Webhooks } from './webhooks.js'
import { root, type GitHubConfig } from './github-auth.js'
import { GitHubConnector } from './github-actions.js'
import {
  WEBHOOK_ENVELOPE_LIMITS,
  WEBHOOK_ROUTE_ROOTS,
  CONNECTOR_CLOUD_WEBHOOKS_FEATURE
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
async function raw(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      throw new RangeError('request too large')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function body(req: IncomingMessage) {
  return JSON.parse((await raw(req, CONNECTOR_LIMITS.maxRequestBytes)).toString()) as unknown
}
const identity = z.object({
  sub: z.string().regex(/^[1-9]\d*$/),
  mid: z.uuidv4(),
  purpose: z.literal('connector-host'),
  exp: z.number().int(),
  iat: z.number().int(),
  aud: z.literal('apimes-connector'),
  plan_until: z.number().int().optional()
})
export function connector(
  db: Outbox,
  issuer: string,
  keys: JWTVerifyGetKey,
  config?: { origin: string; key: Buffer },
  gh?: GitHubConfig
) {
  const quota = new Quota()
  const waiting = new Map<string, () => void>()
  const github = gh
    ? new GitHubConnector(db, gh, (owner) => waiting.get(owner.join(':'))?.())
    : null
  const hooks = config
    ? new Webhooks(db, config.origin, config.key, (owner) => waiting.get(owner.join(':'))?.())
    : null
  const sweep = setInterval(() => {
    db.sweep(Date.now())
    hooks?.sweep(Date.now())
    github?.sweep(Date.now())
  }, 60000)
  sweep.unref()
  const server = createServer({ maxHeaderSize: 16384 }, async (req, res) => {
    function send(status: number, value?: unknown) {
      if (res.destroyed) {
        return
      }
      db.metrics?.inc(`responses_total{code="${status}"}`)
      console.info('connector', status)
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    try {
      const addr = req.socket.remoteAddress
      if (req.url === '/metrics') {
        if (
          !db.metrics ||
          req.method !== 'GET' ||
          addr !== '127.0.0.1' ||
          req.headers['x-real-ip'] ||
          req.headers['x-forwarded-for']
        ) {
          return send(404)
        }
        res.writeHead(200, {
          'content-type': 'text/plain; version=0.0.4',
          'cache-control': 'no-store'
        })
        return res.end(db.metrics.render(db.db, Date.now()))
      }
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
      if (github && req.method === 'POST' && req.url === '/v1/connector/github/webhook') {
        db.metrics?.inc('events_total')
        return send(...(await github.receive(await raw(req, 1024 * 1024), req.headers)))
      }
      if (github && req.method === 'GET' && req.url?.startsWith(`${root}/callback?`)) {
        const target = await github.callback(new URL(req.url, 'https://localhost').searchParams)
        if (!target) {
          return send(400)
        }
        if (typeof target !== 'string') {
          res.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'content-security-policy':
              "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
          })
          // Login is restricted to GitHub's ASCII login pattern and URLs are generated locally.
          const rows = target.choices
            .map(
              ({ login, url }) => `<li><a href="${url.replaceAll('&', '&amp;')}">${login}</a></li>`
            )
            .join('')
          return res.end(
            `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>GitHub</title><h1>选择 GitHub 账户或组织 · Choose a GitHub account or organization</h1><ul>${rows}</ul>`
          )
        }
        res.writeHead(302, {
          location: target,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer'
        })
        return res.end()
      }
      if (hooks && req.method === 'POST' && req.url?.startsWith('/hooks/')) {
        db.metrics?.inc('events_total')
        const match = /^\/hooks\/(wh_[a-zA-Z0-9]{16})(?:\/([a-zA-Z0-9_-]+))?$/.exec(
          req.url.split('?')[0] ?? ''
        )
        const id = match?.[1]
        if (!id) {
          return send(404)
        }
        if (
          req.rawHeaders.some(
            (s) => Buffer.byteLength(s) > WEBHOOK_ENVELOPE_LIMITS.maxHeaderValueLength
          )
        ) {
          return send(431)
        }
        const bytes = await raw(req, WEBHOOK_ENVELOPE_LIMITS.maxBodyBytes)
        return send(
          ...db.transaction(() =>
            hooks.receive(
              id,
              match?.[2] ?? token ?? '',
              bytes,
              req.headers,
              (account) => quota.allow(`hook:${id}`, 60) && quota.allow(`tenant:${account}`, 240)
            )
          )
        )
      }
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
        db.metrics?.limit(claims.sub)
        return send(429)
      }
      const until = db.policy.enforced ? (claims.plan_until ?? 0) : Infinity
      db.plan(owner, claims.plan_until ?? null, claims.iat * 1000)
      const denied = (now: number) => {
        if (now >= claims.exp * 1000) {
          send(401)
          return true
        }
        if (db.refuse(owner[0], now) || now >= until) {
          send(403, { error: 'plan_lapsed' })
          return true
        }
        return false
      }
      if (denied(Date.now())) {
        return
      }
      db.usage?.seen(...owner, Date.now())
      const key = owner.join(':')
      const path = req.url
      if (github && path?.startsWith(`${root}/`) && req.method) {
        const method = req.method
        const input = method === 'POST' || method === 'PUT' ? await body(req) : null
        if (denied(Date.now())) {
          return
        }
        return send(
          ...db.transaction(() =>
            github.manage(owner, method, new URL(path, 'https://localhost'), input)
          )
        )
      }
      if (
        hooks &&
        path &&
        req.method &&
        Object.values(WEBHOOK_ROUTE_ROOTS).some((root) => path.startsWith(root))
      ) {
        const method = req.method
        const input = method === 'POST' || method === 'PUT' ? await body(req) : null
        if (denied(Date.now())) {
          return
        }
        return send(...db.transaction(() => hooks.manage(owner, method, path, input)))
      }
      if (req.method === 'PUT' && path === CONNECTOR_PATHS.hello) {
        const h = ConnectorHelloRequestSchema.parse(await body(req))
        if (denied(Date.now())) {
          return
        }
        if (h.contract !== 1 || h.botPages) {
          return send(400, { error: 'unsupported' })
        }
        const helloRev = db.transaction(() => {
          hooks?.hello(owner, h)
          return db.hello(owner, h)
        })
        waiting.get(key)?.()
        console.info('hello', helloRev)
        return send(200, {
          helloRev,
          features: [
            ...(hooks ? [CONNECTOR_CLOUD_WEBHOOKS_FEATURE] : []),
            ...(github ? ['triggers.github2', 'triggers.github3', 'triggers.ci_finished'] : []),
            // GitHub issues only; every other source answers unsupported. No /replies: a GitHub
            // conversation's answers never become comments, so /actions is the one way to write.
            ...(github?.actionsEnabled ? ['actions', 'set'] : [])
          ]
        })
      }
      if (req.method !== 'POST') {
        return send(404)
      }
      if (github?.actionsEnabled && path === CONNECTOR_PATHS.actions) {
        const input = await body(req)
        if (denied(Date.now())) {
          return
        }
        return send(...(await github.act(owner, input)))
      }
      if (path === CONNECTOR_PATHS.acks) {
        const q = ConnectorAcksRequestSchema.parse(await body(req))
        if (denied(Date.now())) {
          return
        }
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
        const delivery = ConnectorDeliverySchema.parse(await body(req))
        if (denied(Date.now())) {
          return
        }
        const result = db.enqueue(owner, delivery, Date.now())
        if (result === 'queued') {
          waiting.get(key)?.()
        }
        return send(result === 'full' ? 429 : result === 'invalid' ? 400 : 200, { result })
      }
      if (path !== CONNECTOR_PATHS.poll) {
        return send(404)
      }
      const q = ConnectorPollRequestSchema.parse(await body(req))
      if (denied(Date.now())) {
        return
      }
      const deadline = Math.min(
        Date.now() + Math.min(q.holdMs ?? 65000, 65000),
        until,
        claims.exp * 1000 - 500
      )
      if (waiting.has(key)) {
        return send(429)
      }
      while (!res.destroyed) {
        const now = Date.now()
        if (denied(now)) {
          return
        }
        const r = db.poll(owner, q.helloRev, now, Boolean(hooks), Boolean(github))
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
