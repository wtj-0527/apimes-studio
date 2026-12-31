import { createServer } from 'node:http'
import type { JWTVerifyGetKey } from 'jose'
import { ZodError } from 'zod'
import {
  CONNECTOR_CLOUD_BOT_SHARES_FEATURE,
  CONNECTOR_PATHS,
  CONNECTOR_WAKE_FEATURE,
  CONNECTOR_WAKE_MAX_HOLD_MS,
  ConnectorDeliverySchema,
  ConnectorHelloRequestSchema,
  ConnectorPollRequestSchema,
  ConnectorAcksRequestSchema
} from '@apimes-cloud/connector-contract'
import { accountRoutes, sharing, under, type AccountFeatures } from './account-routes.js'
import { bearer, addressOf, body, Quota, raw } from './http-request.js'
import { Webhooks } from './webhooks.js'
import { root, type GitHubConfig } from './github-auth.js'
import { GitHubConnector } from './github-actions.js'
import {
  WEBHOOK_ENVELOPE_LIMITS,
  WEBHOOK_ROUTE_ROOTS,
  CONNECTOR_CLOUD_WEBHOOKS_FEATURE
} from '@apimes-cloud/connector-contract'
import type { Outbox, Owner } from './outbox.js'
import { Computers, COMPUTERS_ROOT } from './computers.js'
import { Introspection, Unavailable, type Identity } from './introspection.js'
import { Shares } from './shares.js'
import {
  TELEGRAM_PAIRINGS,
  TELEGRAM_WEBHOOK,
  TelegramPairings,
  type TelegramConfig
} from './telegram.js'
import { WakeHub } from './wake.js'

export function connector(
  db: Outbox,
  issuer: string,
  keys: JWTVerifyGetKey,
  config?: { origin: string; key: Buffer },
  gh?: GitHubConfig,
  accounts?: AccountFeatures,
  telegramConfig?: TelegramConfig
) {
  const quota = new Quota()
  const hub = new WakeHub(accounts?.wakeUrl ?? null, (owner, now) => db.nextReady(owner, now))
  const wake = (owner: Owner) => hub.wake(owner)
  const github = gh ? new GitHubConnector(db, gh, wake) : null
  const hooks = config ? new Webhooks(db, config.origin, config.key, wake) : null
  const telegram = telegramConfig ? new TelegramPairings(db, telegramConfig) : null
  const sessions = accounts
    ? new Introspection(
        accounts.introspection,
        {
          sessions: () => computers?.watched() ?? [],
          ended: (ids) => computers?.markEnded(ids),
          seen: (who) => hub.verified(who.sessionId, who.verifiedEmail)
        },
        () => db.metrics?.inc('session_check_failed_total')
      )
    : null
  const shares = accounts?.sharing ? new Shares(db, hub, accounts.sharing.maxPerBot) : null
  const computers: Computers | null =
    accounts?.computers && sessions ? new Computers(db, hub, sessions, accounts.desktopOpens) : null
  const { connectorClaims, signInOf, hold, answerShares, answerComputers, upgrade } = accountRoutes({
    db,
    hub,
    quota,
    issuer,
    keys,
    sessions,
    shares,
    computers,
    wakeUrl: accounts?.wakeUrl
  })
  const featuresFor = (shared: boolean, fromGitHub: string[] = []) => [
    ...(shared ? [CONNECTOR_CLOUD_BOT_SHARES_FEATURE] : []),
    ...(hooks ? [CONNECTOR_CLOUD_WEBHOOKS_FEATURE] : []),
    ...fromGitHub,
    // A desktop looks places up (/actions find) only where both are listed.
    ...(github ? ['refs', 'actions'] : []),
    // GitHub issues only; every other source answers unsupported. No /replies: a GitHub
    // conversation's answers never become comments, so /actions is the one way to write.
    ...(github?.actionsEnabled ? ['set'] : [])
  ]
  db.offers([
    ...featuresFor(shares !== null, github?.possibleFeatures),
    ...(hub.offer ? [CONNECTOR_WAKE_FEATURE] : [])
  ])
  const conflicts = setInterval(() => void github?.checkAgain(Date.now()), 5000)
  conflicts.unref()
  const sweep = setInterval(() => {
    db.sweep(Date.now())
    hooks?.sweep(Date.now())
    github?.sweep(Date.now())
    telegram?.sweep(Date.now())
    shares?.sweep(Date.now())
    computers?.sweep(Date.now())
  }, 60000)
  sweep.unref()
  const server = createServer({ maxHeaderSize: 16384 }, async (req, res) => {
    function send(status: number, value?: unknown, headers: Record<string, string> = {}) {
      if (res.destroyed) {
        return
      }
      db.metrics?.inc(`responses_total{code="${status}"}`)
      console.info('connector', status)
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...headers
      })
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
      const ip = addressOf(req)
      if (!ip || !quota.allow(`ip:${ip}`, 600)) {
        return send(429)
      }
      const token = bearer(req)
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
      if (telegram && req.method === 'POST' && req.url === TELEGRAM_WEBHOOK) {
        return send(
          ...(await telegram.receive(
            await raw(req, 256 * 1024),
            req.headers['x-telegram-bot-api-secret-token']
          ))
        )
      }
      const route = req.url?.split('?')[0] ?? ''
      if (!token) {
        return send(401)
      }
      // Off, these answer 404 whatever the token: an app then reads them as not supported.
      if ((under(route, CONNECTOR_PATHS.shares) && !shares) || (under(route, COMPUTERS_ROOT) && !computers)) {
        return send(404)
      }
      if (under(route, CONNECTOR_PATHS.shares)) {
        return await answerShares(req, res, token, send)
      }
      if (under(route, COMPUTERS_ROOT)) {
        return await answerComputers(req, res, token, send)
      }
      const claims = await connectorClaims(token)
      if (!claims) {
        return send(401)
      }
      const who: Identity | null = await signInOf(token, claims)
      if (sessions && claims.sid && !who) {
        return send(401)
      }
      if (claims.scope) {
        return send(403, { error: 'shares_only' })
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
      const path = req.url
      if (github && path?.startsWith(`${root}/`) && req.method) {
        const method = req.method
        const input = method === 'POST' || method === 'PUT' ? await body(req) : null
        const url = new URL(path, 'https://localhost')
        if (method === 'GET' && url.pathname === `${root}/state`) {
          await github.refreshPermissions(owner)
        }
        if (denied(Date.now())) {
          return
        }
        if (method === 'GET' && url.pathname === `${root}/users`) {
          return send(...(await github.users(owner, url.searchParams.get('q') ?? '')))
        }
        return send(
          ...db.transaction(() =>
            github.manage(owner, method, url, input)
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
        await github?.refreshPermissions(owner)
        if (denied(Date.now())) {
          return
        }
        if (h.contract !== 1 || h.botPages) {
          return send(400, { error: 'unsupported' })
        }
        const shared = Boolean(shares) && sharing(who)
        const helloRev = db.transaction(() => {
          hooks?.hello(owner, h)
          const rev = db.hello(owner, h)
          shares?.hello(owner, h, shared ? (who?.displayName ?? '') : null)
          return rev
        })
        wake(owner)
        console.info('hello', helloRev)
        return send(200, {
          helloRev,
          ...(who && hub.offer && h.features.includes(CONNECTOR_WAKE_FEATURE)
            ? { wake: hub.offer }
            : {}),
          features: featuresFor(shared, github?.features)
        })
      }
      if (telegram && path && under(path, TELEGRAM_PAIRINGS) && req.method) {
        const { method } = req
        const input = method === 'POST' ? await body(req) : null
        if (denied(Date.now())) {
          return
        }
        return send(...db.transaction(() => telegram.manage(owner, method, path, input)))
      }
      if (shares && sharing(who) && path?.startsWith(`${CONNECTOR_PATHS.bots}/`) && req.method) {
        const { method } = req
        const [bot, kind, ...rest] = path.slice(CONNECTOR_PATHS.bots.length + 1).split('/')
        if (kind === 'shares') {
          const input = method === 'PUT' ? await body(req) : null
          if (denied(Date.now())) {
            return
          }
          return send(
            ...db.transaction(() => shares.host(owner, method, [bot, ...rest].join('/'), input))
          )
        }
      }
      if (req.method !== 'POST') {
        return send(404)
      }
      if (github && path === CONNECTOR_PATHS.actions) {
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
          wake(owner)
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
        Date.now() +
          (q.holdMs === undefined
            ? 65000
            : Math.max(0, Math.min(q.holdMs, hub.offer ? CONNECTOR_WAKE_MAX_HOLD_MS : 65000))),
        until,
        claims.exp * 1000 - 500
      )
      if (hub.isPolling(owner)) {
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
        const cut = await hold(
          res,
          claims.sid,
          Math.min(deadline - now, 30000, (db.nextReady(owner, now) ?? Infinity) - now),
          (done) => hub.poll(owner, done)
        )
        if (cut) {
          return send(401)
        }
      }
    } catch (error) {
      if (error instanceof RangeError) {
        return send(413)
      }
      if (error instanceof SyntaxError || error instanceof ZodError) {
        return send(400)
      }
      if (error instanceof Unavailable) {
        return send(503, { error: 'unavailable' }, { 'retry-after': '10' })
      }
      send(500)
    }
  })
  server.on('upgrade', upgrade)
  server.on('close', () => {
    clearInterval(sweep)
    clearInterval(conflicts)
    sessions?.close()
    hub.close()
  })
  return server
}
