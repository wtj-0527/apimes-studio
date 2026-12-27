// @orca-isolated-worker
import { once } from 'node:events'
import type { RequestListener } from 'node:http'
import { it, expect } from 'vitest'
import { verifyDesktopLease } from './desktop-auth.js'
import { DesktopBandwidth } from './desktop-bandwidth.js'
import { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'
import { credentials, limits, relayFixture, signingKeys } from './desktop-relay.test-support.js'

it('binds the Ed25519 proof to the challenge, ticket and side, then requires possession of the host box key', async () => {
  const { host, jwks, issuer, ticket, proof } = await credentials()
  const config = { authIssuer: issuer, publicUrl: 'https://relay.test' } as RelayConfig
  const verify = (msg: object) => verifyDesktopLease(msg, 'challenge', config, jwks)
  const token = await ticket('device')
  const valid = proof(token, 'challenge')
  await expect(verify(valid)).resolves.toMatchObject({ proof: null })
  await expect(verify({ ...valid, signature: 'A'.repeat(86) })).rejects.toThrow()
  await expect(verify(proof(token, 'previous'))).rejects.toThrow()
  const hostTicket = await ticket('host')
  await expect(verify(proof(hostTicket, 'challenge'))).rejects.toThrow()
  const challenge = await verify(proof(hostTicket, 'challenge', host))
  expect(challenge.proof?.verify(Buffer.alloc(32).toString('base64'))).toBe(false)
})

it.each([
  ['suspended', 4003],
  ['revoked', 4004],
  ['quota rejected', 4005],
  ['account limit', 4005]
] as const)('enforces desktop leases on %s', async (kind, code) => {
  const keys = signingKeys()
  const meter = new RelayAccountMeter()
  const owner = await credentials(keys)
  const { claims, ticket } = owner
  const spent = new Set<string>()
  let release!: () => void
  const watch = new Promise<void>((resolve) => {
    release = resolve
  })
  const respond: RequestListener = async (req, res) => {
    let body = ''
    for await (const data of req) {
      body += data
    }
    const value = JSON.parse(body)
    if (value.desktopRenewV1 !== true) {
      res.writeHead(400).end()
      return
    }
    if (req.url === '/desktop-consume') {
      if (kind === 'quota rejected') {
        res.writeHead(409).end(JSON.stringify({ error: 'device_limit' }))
        return
      }
      if (spent.has(value.ticket)) {
        res.writeHead(409).end()
        return
      }
      spent.add(value.ticket)
      res.end(JSON.stringify({ serverNow: Date.now() }))
      return
    }
    await watch
    res.end(
      JSON.stringify({
        serverNow: Date.now(),
        revoked: [],
        suspended: [],
        [kind]: [{ grantId: claims.grantId, revision: kind === 'revoked' ? 2 : 1 }]
      })
    )
  }
  const fixture = await relayFixture(owner, respond, meter)
  const { relay, open } = fixture
  try {
    const token = await ticket('device')
    const { ws: first } = await open(token)
    if (kind === 'quota rejected') {
      expect((await once(first, 'close'))[0]).toBe(code)
      return
    }
    expect(JSON.parse(String((await once(first, 'message'))[0])).type).toBe('leased')
    if (kind === 'account limit') {
      const second = await credentials(keys)
      meter.apply({ maxDesktopLinksPerAccount: 1, maxPairedPhonesPerAccount: 3, blocked: [] })
      const { ws: denied } = await open(await second.ticket('device'), false, second.proof)
      const [status, reason] = await once(denied, 'close')
      expect(status).toBe(code)
      expect(String(reason)).toBe('desktop_account_limit')
      const { ws: peer } = await open(await ticket('host'), true)
      expect(JSON.parse(String((await once(peer, 'message'))[0])).type).toBe('leased')
      expect(relay.take().counts.get('1')).toBe(1)
      return
    }
    const { ws: unrelated } = await open(await ticket('host', '2'), true)
    expect((await once(unrelated, 'close'))[0]).toBe(1006)
    const { ws: paired, requestId, challenge } = await open(await ticket('host'), true)
    // `correlated`, the earlier name, would make 0.0.6 nightly builds drop their routes.
    expect(challenge).toEqual({
      type: 'challenge',
      nonce: expect.any(String),
      desktopResumeV2: true
    })
    expect(requestId).toBeTruthy()
    expect(JSON.parse(String((await once(paired, 'message'))[0]))).toMatchObject({
      type: 'leased',
      requestId
    })
    const hostClosed = once(paired, 'close')
    const closed = once(first, 'close')
    release()
    expect((await closed)[0]).toBe(code)
    expect((await hostClosed)[0]).toBe(code)
    const { ws: replay } = await open(token)
    expect((await once(replay, 'close'))[0]).toBe(1006)
  } finally {
    release()
    fixture.close()
  }
})
it('limits an account across two streams, sends input before video and rejects excess backlog', () => {
  const b = new DesktopBandwidth(limits)
  const sent: string[] = []
  for (const id of ['a', 'b']) {
    for (let i = 0; i < 16; i++) {
      expect(b.enqueue(id, '1', 12000, () => sent.push('video'), true)).toBe(true)
    }
    expect(b.enqueue(id, '1', 12000, () => sent.push(id))).toBe(true)
  }
  const start = performance.now()
  b.tick(start + 50)
  expect(sent).toEqual(['a', 'b'])
  for (let i = 0; i < 4; i++) {
    expect(b.enqueue('a', '1', 16000, () => {})).toBe(true)
  }
  expect(b.enqueue('a', '1', 16000, () => {})).toBe(false)
  b.phone(6_000_000)
  b.tick(start + 300)
  expect(sent).toEqual(['a', 'b'])
})
