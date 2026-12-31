import { createHash, generateKeyPairSync, sign as signWith } from 'node:crypto'
import nacl from 'tweetnacl'
import { beforeEach, expect, it, vi } from 'vitest'
import type { OrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-store'
import { DesktopKeyProof } from './desktop-key-proof'

vi.mock('../../network/server-clock', () => ({ serverNow: () => 1_790_000_000_000 }))

const NOW = 1_790_000_000_000
const ORIGIN = 'https://sign-in.example.com'
const key = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(3))
const publicKey = Buffer.from(key.publicKey).toString('base64url')
const website = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' })

const CLAIMS = {
  iss: ORIGIN,
  aud: 'apimes-desktop-pass',
  purpose: 'desktop-pass',
  sub: 'ada',
  sid: 'session1',
  desktopKey: publicKey,
  logins: ['key-7'],
  iat: NOW / 1000 - 60,
  exp: NOW / 1000 + 3540
}
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
function pass(change: object = {}, by = website) {
  const body = `${part({ alg: 'ES256', kid: 'k1' })}.${part({ ...CLAIMS, ...change })}`
  const signature = signWith('sha256', Buffer.from(body), {
    key: by.privateKey,
    dsaEncoding: 'ieee-p1363'
  })
  return `${body}.${signature.toString('base64url')}`
}

let session: Partial<OrcaCloudSession>
let status: number
let asked: { authorization?: string; body: Record<string, unknown> }[]

const fetchImpl: typeof fetch = async (input, init) => {
  if (String(input).endsWith('/.well-known/jwks.json')) {
    const jwk = website.publicKey.export({ format: 'jwk' })
    return Response.json(
      { keys: [{ ...jwk, kid: 'k1' }] },
      { headers: { date: new Date(NOW).toUTCString() } }
    )
  }
  expect(String(input)).toBe(`${ORIGIN}/v1/desktop/auth/desktop-key`)
  asked.push({
    authorization: new Headers(init?.headers).get('authorization') ?? undefined,
    body: JSON.parse(String(init?.body))
  })
  const answer = { desktopPass: { token: pass(), expiresAt: NOW + 3_540_000 } }
  return Response.json(status === 200 ? answer : {}, { status })
}

const proof = (apimesKey: string | null = null) =>
  new DesktopKeyProof({
    api: { publicKey, sign: (input) => nacl.sign.detached(input, key.secretKey) },
    origin: ORIGIN,
    account: async (run) => ({
      status: 'ok',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the proof reads only the passes.
      value: await run('access1', ORIGIN, session as OrcaCloudSession)
    }),
    apimesKey: () => apimesKey,
    fetchImpl
  })

beforeEach(() => {
  vi.setSystemTime(NOW)
  session = {}
  status = 200
  asked = []
})

it('takes only the website’s own, current word for a desktop key', async () => {
  const own = proof()
  expect(await own.read(pass())).toEqual({
    userId: 'ada',
    deviceKey: publicKey,
    session: 'session1',
    logins: ['key-7']
  })
  const bad = [
    pass({}, stranger),
    pass({ iss: 'https://other.example.com' }),
    pass({ aud: 'apimes-phone-pass' }),
    pass({ purpose: 'phone-pass' }),
    pass({ exp: NOW / 1000 - 301 }),
    pass({ logins: [] }),
    'access1'
  ]
  for (const one of bad) {
    expect(await own.read(one)).toBe('bad_pass')
  }
})

it('binds its key with the sign-in ticket or the APIMes key, never the access token', async () => {
  session.desktopKeyTicket = { token: 'ticket', expiresAt: NOW + 1000 }
  await proof('apimes-key').own()
  session.desktopKeyTicket = { token: 'ticket', expiresAt: NOW }
  await proof('apimes-key').own()
  await proof().own()
  expect(asked.map((one) => one.authorization)).toEqual([
    'Bearer ticket',
    'Bearer apimes-key',
    undefined
  ])
  const { body } = asked[0]!
  const hash = createHash('sha256').update('access1').digest('hex')
  const signed = Buffer.from(`apimes-desktop-key-v1\n${publicKey}\n${NOW}\n${hash}`)
  expect(body).toMatchObject({ accessToken: 'access1', publicKey, issuedAt: NOW })
  expect(
    nacl.sign.detached.verify(
      signed,
      Buffer.from(String(body.signature), 'base64url'),
      key.publicKey
    )
  ).toBe(true)
})

it('asks again only when this sign-in has no word for this key', async () => {
  const token = pass()
  session.desktopPass = { token, expiresAt: NOW + 3_540_000 }
  expect(await proof().own()).toBe(token)
  expect(asked).toEqual([])
  session.desktopPass = { token: pass({ desktopKey: 'A'.repeat(43) }), expiresAt: NOW + 3_540_000 }
  status = 409
  const own = proof()
  await expect(own.own()).rejects.toThrow('sign_in_again')
  await expect(own.own()).rejects.toThrow('sign_in_again')
  expect(asked).toHaveLength(1)
  status = 404
  await expect(proof().own()).rejects.toThrow('direct_unavailable')
})

it('keeps the sign-in ticket through an outage and binds once the website is back', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    session.desktopKeyTicket = { token: 'ticket', expiresAt: NOW + 1000 }
    status = 503
    const own = proof()
    await expect(own.own()).rejects.toThrow('network')
    await vi.advanceTimersByTimeAsync(30_000)
    status = 200
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(asked.map((one) => one.authorization)).toEqual(Array(3).fill('Bearer ticket'))
  } finally {
    vi.useRealTimers()
  }
})
