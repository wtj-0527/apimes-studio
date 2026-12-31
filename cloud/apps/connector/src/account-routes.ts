import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import {
  CONNECTOR_PATHS,
  CONNECTOR_WAKE_TOKEN_AUDIENCE,
  CONNECTOR_WAKE_TOKEN_PURPOSE,
  ConnectorSharePermitsRequestSchema
} from '@apimes-cloud/connector-contract'
import { COMPUTERS_ROOT, type Computers } from './computers.js'
import { addressOf, bearer, body, type Quota } from './http-request.js'
import {
  PHONES_FLAG,
  SHARING_FLAG,
  type Identity,
  type Introspection,
  type IntrospectionConfig
} from './introspection.js'
import type { Outbox, Owner } from './outbox.js'
import type { Guest } from './share-rows.js'
import { shareWait, type Shares } from './shares.js'
import { isWakePath, refuseUpgrade, type WakeHub } from './wake.js'

const identity = z.object({
  sub: z.string().regex(/^[1-9]\d*$/),
  mid: z.uuidv4(),
  purpose: z.literal('connector-host'),
  exp: z.number().int(),
  iat: z.number().int(),
  aud: z.literal('apimes-connector'),
  plan_until: z.number().int().optional(),
  sid: z.string().min(1).max(256).optional(),
  // A guest's: an account without a plan, for what others share with it.
  scope: z.literal('shares').optional()
})
const wakeIdentity = z.object({
  sub: z.string().regex(/^[1-9]\d*$/),
  mid: z.uuidv4(),
  sid: z.string().min(1).max(256),
  purpose: z.literal(CONNECTOR_WAKE_TOKEN_PURPOSE)
})
const MACHINE_ID_HEADER = 'x-apimes-studio-machine-id'
const WAKE_URL_HEADER = 'x-apimes-studio-wake-url'
const SIGN_IN_HOLD_MS = 15000
const machineId = z.uuidv4()
export const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

export const sharing = (who: Identity | null) => who?.flags[SHARING_FLAG] === true

/** What needs the sign-in service; without it none of these answers. */
export type AccountFeatures = {
  introspection: IntrospectionConfig
  sharing?: { maxPerBot: number }
  computers?: boolean
  /** Whether an account's computers may ask each other to open, as its phones do. */
  desktopOpens?: boolean
  /** Where computers dial the wake socket (wss). */
  wakeUrl?: string
}
type Context = {
  db: Outbox
  hub: WakeHub
  quota: Quota
  issuer: string
  keys: JWTVerifyGetKey
  sessions: Introspection | null
  shares: Shares | null
  computers: Computers | null
  wakeUrl: string | undefined
}
/** The routes a sign-in decides: sharing, a phone's computers and the wake socket. */
export function accountRoutes(context: Context) {
  const { db, hub, quota, issuer, keys, sessions, shares, computers, wakeUrl } = context
  const connectorClaims = (token: string) =>
    jwtVerify(token, keys, {
      algorithms: ['ES256'],
      issuer,
      audience: 'apimes-connector',
      maxTokenAge: 300
    })
      .then(({ payload }) => identity.parse(payload))
      .then((claims) => (claims.exp - claims.iat > 300 ? null : claims))
      .catch(() => null)
  /** The live sign-in a connector token belongs to; null once it ended, or it isn't that token's. */
  async function signInOf(token: string, claims: { sub: string; sid?: string | undefined }) {
    const who = sessions && claims.sid ? await sessions.identify(token) : null
    return who?.tokenUse === 'connector' &&
      who.kind === 'desktop' &&
      who.userId === claims.sub &&
      who.sessionId === claims.sid
      ? who
      : null
  }
  /** Waits for `subscribe`'s call, the time, the caller leaving or their sign-in ending (true then). */
  function hold(
    res: ServerResponse,
    session: string | undefined,
    ms: number,
    subscribe: (done: () => void) => () => unknown
  ) {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(finish, ms)
      const leave = () => finish()
      const release = session ? sessions?.hold(session, () => finish(true)) : undefined
      const unsubscribe = subscribe(leave)
      res.once('close', leave)
      function finish(cut = false) {
        clearTimeout(timer)
        res.off('close', leave)
        release?.()
        unsubscribe()
        resolve(cut)
      }
    })
  }
  type Send = (status: number, value?: unknown, headers?: Record<string, string>) => void

  async function answerShares(req: IncomingMessage, res: ServerResponse, token: string, send: Send) {
    const url = new URL(req.url ?? '', 'https://localhost')
    const [, share, verb] = /^\/v1\/shares\/([A-Za-z0-9_-]{1,128})\/([a-z]+)$/.exec(url.pathname) ?? []
    const { method } = req
    if (!shares || !sessions) {
      return send(404)
    }
    const claims = await connectorClaims(token)
    // Not a signed token: a teammate's phone's own credential.
    if (!token.includes('.') && share && verb === 'messages' && (method === 'POST' || method === 'GET')) {
      // Checked before it is counted, so made-up ids can't fill the quota's table.
      if (!shares.takes(token, share)) {
        return send(404, { error: 'unknown_share' })
      }
      if (!quota.allow(`share:${share}`, 240)) {
        return send(429)
      }
      const input = method === 'POST' ? await body(req) : null
      return send(...db.transaction(() => shares.phone(token, share, method, input)))
    }
    const signIn = !claims && !token.includes('.')
    const who = claims
      ? await signInOf(token, claims)
      : signIn
        ? await sessions.identify(token)
        : null
    const read = method === 'GET' && url.pathname === `${CONNECTOR_PATHS.shares}/mine`
    // The sign-in itself only reads the list; everything else takes a connector token.
    if (!who || who.kind !== 'desktop' || (!claims && who.tokenUse !== 'session')) {
      return send(401)
    }
    if (!claims && !read) {
      return send(403, { error: 'wrong_client' })
    }
    if (!quota.allow(`account:${who.userId}`, 240)) {
      return send(429)
    }
    if (!who.flags[SHARING_FLAG]) {
      return send(404)
    }
    if (claims && method === 'POST' && url.pathname === `${CONNECTOR_PATHS.shares}/permits`) {
      const { shareIds } = ConnectorSharePermitsRequestSchema.parse(await body(req))
      const found = shares.permitted([claims.sub, claims.mid], shareIds)
      const access = found.length
        ? await sessions.shareAccess(who.userId, [...new Set(found.map(({ guest }) => guest))])
        : { direct: [], inactive: [] }
      return send(200, {
        v: 1,
        shares: found.map(({ shareId, guest, on }) => ({
          shareId,
          direct: on && access.direct.includes(guest),
          guestActive: !access.inactive.includes(guest)
        }))
      })
    }
    const guest: Guest = { account: who.userId, email: who.verifiedEmail, name: who.displayName }
    if (!read) {
      if (method !== 'POST' || !share || !verb || !['accept', 'decline', 'messages'].includes(verb)) {
        return send(404)
      }
      const input = await body(req)
      return send(...db.transaction(() => shares.act(guest, share, verb, input)))
    }
    const wait = shareWait.safeParse(Object.fromEntries(url.searchParams)).data
    const deadline = Date.now() + SIGN_IN_HOLD_MS
    while (wait && guest.email && !shares.hasOffer(guest, wait.waitShare, wait.device)) {
      const left = deadline - Date.now()
      if (left <= 0 || res.destroyed) {
        break
      }
      const cut = await hold(res, who.sessionId, left, (done) =>
        hub.onGuestChange((account) => account === who.userId && done())
      )
      if (cut) {
        return send(401)
      }
    }
    return send(
      ...(db.transaction(() => shares.mine(guest)) as [number, unknown]),
      !claims && wakeUrl ? { [WAKE_URL_HEADER]: wakeUrl } : {}
    )
  }

  async function answerComputers(req: IncomingMessage, res: ServerResponse, token: string, send: Send) {
    if (!computers || !sessions) {
      return send(404)
    }
    const who = await sessions.identify(token)
    if (!who || (who.tokenUse !== 'session' && who.tokenUse !== 'phone-pass')) {
      return send(401)
    }
    if (!quota.allow(`account:${who.userId}`, 240)) {
      return send(429)
    }
    if (!who.flags[PHONES_FLAG]) {
      return send(404)
    }
    const url = new URL(req.url ?? '', 'https://localhost')
    const { method } = req
    const path = url.pathname.slice(COMPUTERS_ROOT.length)
    const request = /^\/opens\/([A-Za-z0-9_-]{1,128})$/.exec(path)?.[1]
    if (path === '/this' || (request && method === 'PUT')) {
      const machine = machineId.safeParse(req.headers[MACHINE_ID_HEADER]).data
      if (who.kind !== 'desktop' || who.tokenUse !== 'session' || !machine) {
        return send(403, { error: 'wrong_client' })
      }
      const owner: Owner = [who.userId, machine]
      if (request) {
        return send(...computers.answer(owner, request, await body(req)))
      }
      if (method === 'DELETE') {
        return send(...computers.unregister(owner))
      }
      return method === 'PUT' ? send(...(await computers.register(owner, who.sessionId, await body(req)))) : send(404)
    }
    const fromComputer = who.kind === 'desktop'
    if (fromComputer && !(computers.desktopOpens && who.tokenUse === 'session')) {
      return send(403, { error: 'wrong_client' })
    }
    if (method === 'GET' && !path) {
      return send(...(await computers.list(who.userId)))
    }
    const computer = /^\/([A-Za-z0-9_-]{1,128})\/open$/.exec(path)?.[1]
    if (method === 'POST' && computer && fromComputer) {
      if (!quota.allow(`computer-ask:${who.userId}`, 20)) {
        return send(429)
      }
      return send(...(await computers.openFromComputer(who, computer, await body(req))))
    }
    if (method === 'POST' && computer) {
      return send(...(await computers.open(who, computer, await body(req))))
    }
    if (method !== 'GET' || !request) {
      return send(404)
    }
    if (url.searchParams.get('wait') === '1') {
      let waits = true
      const cut = await hold(res, who.sessionId, SIGN_IN_HOLD_MS, (done) => {
        const release = computers.onAnswer(who, request, done)
        waits = release !== null
        if (!waits) {
          queueMicrotask(done)
        }
        return release ?? (() => {})
      })
      if (cut) {
        return send(401)
      }
    }
    return send(...computers.state(who, request))
  }
  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => {})
    void (async () => {
      const ip = addressOf(req)
      const token = bearer(req)
      if (!isWakePath(req.url) || !sessions || !wakeUrl) {
        return refuseUpgrade(socket, 404)
      }
      if (!ip || !quota.allow(`ip:${ip}`, 600)) {
        return refuseUpgrade(socket, 503, 'Retry-After: 60\r\n')
      }
      const claims = token
        ? await jwtVerify(token, keys, {
            algorithms: ['ES256'],
            issuer,
            audience: CONNECTOR_WAKE_TOKEN_AUDIENCE,
            requiredClaims: ['exp']
          })
            .then(({ payload }) => wakeIdentity.parse(payload))
            .catch(() => null)
        : null
      const who = token && claims ? await sessions.identify(token) : null
      if (
        !claims ||
        who?.tokenUse !== 'wake' ||
        who.kind !== 'desktop' ||
        who.userId !== claims.sub ||
        who.sessionId !== claims.sid
      ) {
        return refuseUpgrade(socket, 401)
      }
      hub.accept(req, socket, head, {
        owner: [claims.sub, claims.mid],
        session: claims.sid,
        email: who.verifiedEmail
      }, (cut) => sessions.hold(claims.sid, cut))
    })().catch(() => refuseUpgrade(socket, 503, 'Retry-After: 10\r\n'))
  }
  return { connectorClaims, signInOf, hold, answerShares, answerComputers, upgrade }
}
