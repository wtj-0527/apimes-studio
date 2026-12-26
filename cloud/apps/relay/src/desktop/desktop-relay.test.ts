// @orca-isolated-worker
import {
  APIMES_STUDIO_HOST_PROOF_DOMAINS as domains,
  buildHostProofMacInput
} from '@apimes-cloud/relay-contract/host-proof-transcript'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import nacl from 'tweetnacl'
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from 'jose'
import { it, expect } from 'vitest'
import { desktopRelay } from './desktop-relay.js'
import { verifyDesktopLease } from './desktop-auth.js'
import { DesktopBandwidth } from './desktop-bandwidth.js'
import { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'

const limits = { sessionMbps: 3, accountMbps: 4, nodeMbps: 80, sessions: 32 }
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('base64url')
async function signingKeys() {
  return generateKeyPair('ES256', { extractable: true })
}
async function credentials(keys = signingKeys()) {
  const { privateKey, publicKey } = await keys
  const jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), alg: 'ES256', kid: 'k' }]
  })
  const device = nacl.sign.keyPair(),
    host = nacl.sign.keyPair(),
    box = nacl.box.keyPair()
  const issuer = 'https://issuer.test'
  const claims = {
    grantId: randomUUID(),
    revision: 1,
    scope: 'desktop.remote',
    purpose: 'desktop-lease',
    deviceClass: 'desktop',
    hostId: hash(box.publicKey).slice(0, 16),
    hostPublicKeyHash: hash(box.publicKey),
    hostKeyHash: hash(host.publicKey),
    deviceKeyHash: hash(device.publicKey),
    deviceId: hash(device.publicKey)
  }
  async function ticket(side: string, account = '1') {
    return new SignJWT({ ...claims, side })
      .setProtectedHeader({ alg: 'ES256', kid: 'k' })
      .setIssuer(issuer)
      .setAudience('apimes-studio-desktop-v1')
      .setIssuedAt()
      .setSubject(account)
      .setExpirationTime('30s')
      .setJti(randomUUID())
      .sign(privateKey)
  }
  function proof(ticket: string, nonce: string, signer = device) {
    const signature = nacl.sign.detached(
      Buffer.from(`apimes-desktop-relay-v1\n${nonce}\n${ticket}`),
      signer.secretKey
    )
    return {
      ticket,
      publicKey: Buffer.from(signer.publicKey).toString('base64url'),
      hostPublicKeyB64: Buffer.from(box.publicKey).toString('base64'),
      signature: Buffer.from(signature).toString('base64url')
    }
  }
  return { claims, host, box, jwks, issuer, ticket, proof }
}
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
  const { claims, host, box, issuer, jwks, ticket, proof } = await credentials(keys)
  const spent = new Set<string>()
  let release!: () => void
  const watch = new Promise<void>((resolve) => {
    release = resolve
  })
  const server = createServer(async (req, res) => {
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
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('no listener')
  }
  const url = `http://127.0.0.1:${address.port}`
  const relay = desktopRelay(
    {
      role: 'combined',
      desktop: limits,
      authIssuer: issuer,
      publicUrl: url,
      accountReport: { url: `${url}/report`, secret: 'fixture' }
    } as RelayConfig,
    jwks,
    meter
  )!
  server.on('upgrade', (r, s, b) => relay.sockets.handleUpgrade(r, s, b, relay.admit))
  let requestId: string | undefined
  async function open(token: string, isHost = false, sign = proof) {
    const ws = new WebSocket(url.replace('http', 'ws'))
    const [message] = await once(ws, 'message')
    const challenge = JSON.parse(String(message))
    requestId = isHost && challenge.correlated ? challenge.nonce : undefined
    ws.send(
      JSON.stringify({ ...sign(token, challenge.nonce, isHost ? host : undefined), requestId })
    )
    if (isHost) {
      const [packet] = await once(ws, 'message')
      const c = JSON.parse(String(packet))
      const bytes = nacl.box.open(
        Buffer.from(c.ciphertextB64, 'base64'),
        Buffer.from(c.nonceB64, 'base64'),
        Buffer.from(c.relayEphemeralPublicKeyB64, 'base64'),
        box.secretKey
      )
      if (!bytes) {
        throw new Error('missing proof')
      }
      const transcript = bytes.slice(Buffer.byteLength(domains.challenge) + 5, -32)
      const mac = createHmac('sha256', bytes.slice(-32))
        .update(buildHostProofMacInput(transcript, domains))
        .digest('base64')
      ws.send(JSON.stringify({ proof: mac }))
    }
    return ws
  }
  try {
    const token = await ticket('device')
    const first = await open(token)
    if (kind === 'quota rejected') {
      expect((await once(first, 'close'))[0]).toBe(code)
      return
    }
    expect(JSON.parse(String((await once(first, 'message'))[0])).type).toBe('leased')
    if (kind === 'account limit') {
      const second = await credentials(keys)
      meter.apply({ maxDesktopLinksPerAccount: 1, maxPairedPhonesPerAccount: 3, blocked: [] })
      const denied = await open(await second.ticket('device'), false, second.proof)
      const [status, reason] = await once(denied, 'close')
      expect(status).toBe(code)
      expect(String(reason)).toBe('desktop_account_limit')
      const peer = await open(await ticket('host'), true)
      expect(JSON.parse(String((await once(peer, 'message'))[0])).type).toBe('leased')
      expect(relay.take().counts.get('1')).toBe(1)
      return
    }
    const unrelated = await open(await ticket('host', '2'), true)
    expect((await once(unrelated, 'close'))[0]).toBe(1006)
    const paired = await open(await ticket('host'), true)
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
    const replay = await open(token)
    expect((await once(replay, 'close'))[0]).toBe(1006)
  } finally {
    release()
    relay.stop()
    server.closeAllConnections()
    server.close()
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
