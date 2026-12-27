import {
  APIMES_STUDIO_HOST_PROOF_DOMAINS as domains,
  buildHostProofMacInput
} from '@apimes-cloud/relay-contract/host-proof-transcript'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import type { Duplex } from 'node:stream'
import { WebSocket } from 'ws'
import nacl from 'tweetnacl'
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from 'jose'
import { desktopRelay } from './desktop-relay.js'
import { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayConfig } from '../config.js'

export const limits = { sessionMbps: 3, accountMbps: 4, nodeMbps: 80, sessions: 32 }
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('base64url')
export async function signingKeys() {
  return generateKeyPair('ES256', { extractable: true })
}
export async function credentials(keys = signingKeys()) {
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
  async function ticket(side: string, account = '1', life = '30s') {
    return new SignJWT({ ...claims, side })
      .setProtectedHeader({ alg: 'ES256', kid: 'k' })
      .setIssuer(issuer)
      .setAudience('apimes-studio-desktop-v1')
      .setIssuedAt()
      .setSubject(account)
      .setExpirationTime(life)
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
  return { claims, host, device, box, jwks, issuer, ticket, proof }
}

export async function proveHost(ws: WebSocket, secretKey: Uint8Array) {
  const [packet] = await once(ws, 'message')
  const c = JSON.parse(String(packet))
  const bytes = nacl.box.open(
    Buffer.from(c.ciphertextB64, 'base64'),
    Buffer.from(c.nonceB64, 'base64'),
    Buffer.from(c.relayEphemeralPublicKeyB64, 'base64'),
    secretKey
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

export async function relayFixture(
  { host, box, issuer, jwks, proof }: Awaited<ReturnType<typeof credentials>>,
  respond: RequestListener,
  meter = new RelayAccountMeter()
) {
  const server = createServer(respond)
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
      cellId: 'cell-test',
      desktop: limits,
      authIssuer: issuer,
      publicUrl: url,
      accountReport: { url: `${url}/report`, secret: 'fixture' }
    } as RelayConfig,
    jwks,
    meter
  )!
  const noop = () => {}
  const upgraded = new Set<Duplex>()
  server.on('upgrade', (...request) => {
    upgraded.add(request[1])
    relay.upgrade(request, relay.enter('127.0.0.1')!, noop, noop)
  })
  const prove = (ws: WebSocket) => proveHost(ws, box.secretKey)
  async function open(token: string, isHost = false, sign = proof, legacy = false) {
    const ws = new WebSocket(url.replace('http', 'ws'))
    const [message] = await once(ws, 'message')
    const challenge = JSON.parse(String(message))
    const requestId = challenge.desktopResumeV2 && !legacy ? challenge.nonce : undefined
    ws.send(
      JSON.stringify({ ...sign(token, challenge.nonce, isHost ? host : undefined), requestId })
    )
    if (isHost) {
      await prove(ws)
    }
    return { ws, requestId, challenge }
  }
  return {
    relay,
    open,
    prove,
    // Desktop connections only, without the relay's own requests.
    connections: () =>
      [...upgraded].filter((socket) => !socket.destroyed).length,
    close() {
      relay.stop()
      server.closeAllConnections()
      server.close()
    }
  }
}
