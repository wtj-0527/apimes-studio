// A connector with a stand-in sign-in service, whose sessions a test ends or changes. It answers by
// the Go service's own rules (studiocloud/identity.go: Introspect and endedSessions).
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { generateKeyPair, SignJWT } from 'jose'
import { Outbox } from '../src/outbox.js'
import { connector } from '../src/server.js'

export type Session = {
  id: string
  user: string
  kind: 'desktop' | 'phone'
  email: string | null
  key?: string
  ended?: boolean
}
export const machine = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const key32 = (n: number) => Buffer.alloc(32, n).toString('base64')

export async function accounts(
  desktopOpens = false,
  wakeUrl: string | undefined = 'ws://127.0.0.1/v1/connector/wake'
) {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const db = new Outbox(':memory:')
  const tokens = new Map<string, { session: Session; tokenUse: string }>()
  const sessions = new Map<string, Session>()
  const state = { up: true, asked: 0, sharing: true, phones: true, direct: true, disabled: [] as string[] }
  const isLive = (session: Session | undefined) =>
    session !== undefined && !session.ended && (session.kind === 'desktop' || state.phones)
  const request: typeof fetch = async (_url, init) => {
    state.asked++
    if (!state.up) {
      return new Response('', { status: 503 })
    }
    const q = JSON.parse(String(init?.body))
    if (q.sessionIds) {
      const ids: string[] = q.sessionIds
      if (q.token !== undefined || ids.length > 200 || !ids.every((id) => /^[1-9]\d*$/.test(id))) {
        return Response.json({ error: 'invalid_request' }, { status: 400 })
      }
      return Response.json({ ended: ids.filter((id) => !isLive(sessions.get(id))) })
    }
    if (q.shareOwner) {
      if (q.token !== undefined || !Array.isArray(q.accountIds)) {
        return Response.json({ error: 'invalid_request' }, { status: 400 })
      }
      const ids: string[] = q.accountIds
      const inactive = ids.filter((id) => state.disabled.includes(id))
      const on = state.direct && !state.disabled.includes(q.shareOwner)
      return Response.json({ direct: on ? ids.filter((id) => !inactive.includes(id)) : [], inactive })
    }
    const found = tokens.get(q.token)
    if (!found || !isLive(found.session)) {
      return Response.json({ active: false })
    }
    const { session, tokenUse } = found
    return Response.json({
      active: true,
      userId: session.user,
      sessionId: session.id,
      kind: session.kind,
      tokenUse,
      ...(session.key ? { deviceKey: session.key } : {}),
      verifiedEmail: session.email,
      displayName: `User ${session.user}`,
      studioPlan: { entitled: true, expiresAt: null },
      flags: { 'bots.teamSharing': state.sharing, 'mobile.signInWithPass': state.phones }
    })
  }
  const server = connector(db, 'https://issuer', async () => publicKey, undefined, undefined, {
    introspection: { url: 'http://127.0.0.1:1/x', key: 'k'.repeat(32), request },
    sharing: { maxPerBot: 2 },
    computers: true,
    desktopOpens,
    ...(wakeUrl ? { wakeUrl } : {})
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const sign = async (session: Session, use: 'connector' | 'wake', mid: string, claims: object = {}) => {
    const token = await new SignJWT({
      purpose: use === 'wake' ? 'connector-wake' : 'connector-host',
      mid,
      sid: session.id,
      ...claims
    })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuer('https://issuer')
      .setAudience(use === 'wake' ? 'apimes-connector-wake' : 'apimes-connector')
      .setSubject(session.user)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
    sessions.set(session.id, session)
    tokens.set(token, { session, tokenUse: use })
    return token
  }
  const signIn = (session: Session, tokenUse = 'session') => {
    const token = `sca_${session.id}_${tokenUse}`
    sessions.set(session.id, session)
    tokens.set(token, { session, tokenUse })
    return token
  }
  const call = async (
    token: string,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : undefined,
      headers: response.headers
    }
  }
  const close = () => {
    server.closeAllConnections()
    server.close()
    db.close()
  }
  return { db, state, port, sign, signIn, call, close }
}
export const helloBody = (sharedWith: object[], features = ['bots.shares']) => ({
  v: 1,
  contract: 1,
  hostName: 'Mac',
  runtime: 'desktop',
  platform: 'mac',
  orcaVersion: '1',
  features,
  sources: [],
  promptKinds: [],
  hostKey: key32(1),
  bots: [{ id: 'bot', agent: 'codex', name: 'Scout', members: [], paused: false, sharedWith }]
})
