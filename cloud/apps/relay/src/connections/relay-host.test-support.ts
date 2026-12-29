import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  APIMES_STUDIO_HOST_PROOF_DOMAINS as domains,
  buildHostProofMacInput
} from '@apimes-cloud/relay-contract/host-proof-transcript'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import nacl from 'tweetnacl'
import { onTestFinished } from 'vitest'
import { WebSocket } from 'ws'
import { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import { loadRelayConfig } from '../config.js'
import { openInMemoryRelayDatabase } from '../database/database.js'
import { createRelayServer } from '../relay-server.js'

type Frame = Record<string, unknown> & { type: string }

function open(url: string, headers: Record<string, string>) {
  const ws = new WebSocket(url, { headers })
  const frames: Frame[] = []
  const waiting: (() => void)[] = []
  let closed: { code: number; reason: string } | null = null
  const wake = () => waiting.splice(0).forEach((resolve) => resolve())
  ws.on('message', (raw) => {
    frames.push(JSON.parse(String(raw)))
    wake()
  })
  ws.on('close', (code, reason) => {
    closed = { code, reason: String(reason) }
    wake()
  })
  ws.on('error', () => {})
  const next = async (type: string): Promise<Frame> => {
    for (;;) {
      const at = frames.findIndex((frame) => frame.type === type)
      if (at !== -1) {
        return frames.splice(at, 1)[0]!
      }
      if (closed) {
        throw new Error(`closed before ${type}: ${JSON.stringify(closed)}`)
      }
      await new Promise<void>((resolve) => waiting.push(resolve))
    }
  }
  const ended = async () => {
    while (!closed) {
      await new Promise<void>((resolve) => waiting.push(resolve))
    }
    return closed
  }
  return { ws, frames, next, ended, send: (frame: Frame) => ws.send(JSON.stringify(frame)) }
}

/** A relay server on an empty database, with computers and phones to connect to it. */
export async function relayFixture(env: Record<string, string>) {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), alg: 'ES256', kid: 'k' }
  const jwks = createServer((_, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ keys: [jwk] }))
  }).listen(0, '127.0.0.1')
  await once(jwks, 'listening')
  const issuer = 'https://issuer.test'
  const config = loadRelayConfig({
    APIMES_STUDIO_RELAY_PUBLIC_URL: 'http://127.0.0.1:1',
    APIMES_STUDIO_RELAY_CELL_URL: 'http://127.0.0.1:1',
    APIMES_STUDIO_RELAY_AUTH_ISSUER: issuer,
    APIMES_STUDIO_RELAY_JWKS_URL: `http://127.0.0.1:${(jwks.address() as AddressInfo).port}/`,
    APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: 'k'.repeat(48),
    APIMES_STUDIO_RELAY_ADMIN_AUDIENCE: 'http://127.0.0.1:1/v1/admin/drain',
    APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT: 'deploy@example.test',
    ...env
  })
  const database = await openInMemoryRelayDatabase()
  const { server, sessions } = createRelayServer(config, database)
  const meter = new RelayAccountMeter()
  meter.apply({ maxPairedPhonesPerAccount: 3, blocked: [], requireAppAttestation: true })
  sessions.setAccountMeter(meter)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
  const firstComputer = nacl.box.keyPair()
  const hostIdOf = (key: nacl.BoxKeyPair) =>
    createHash('sha256').update(key.publicKey).digest('base64url').slice(0, 16)
  const sign = (claims: object, expiresAt: string | number = '5m') =>
    new SignJWT({ prof: 'p', relayHostId: hostIdOf(firstComputer), purpose: 'host-control', ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: 'k' })
      .setIssuer(issuer)
      .setAudience('apimes-studio-relay')
      .setSubject('7')
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .sign(privateKey)
  const sockets: WebSocket[] = []
  onTestFinished(async () => {
    sockets.forEach((ws) => ws.terminate())
    server.close()
    jwks.closeAllConnections()
    jwks.close()
    await database.close()
  })
  const host = async (
    capabilities: string,
    claims: object,
    key = firstComputer,
    { expiresAt, resume }: { expiresAt?: number; resume?: Frame } = {}
  ) => {
    const relayHostId = hostIdOf(key)
    const bearer = await sign({ relayHostId, ...claims }, expiresAt)
    const control = open(`${base}/v1/host/control`, {
      authorization: `Bearer ${bearer}`,
      'x-apimes-studio-host-capabilities': capabilities
    })
    sockets.push(control.ws)
    await once(control.ws, 'open')
    control.send({
      type: 'host-hello',
      v: 1,
      relayHostId,
      assignmentEpoch: 1,
      hostPublicKeyB64: Buffer.from(key.publicKey).toString('base64'),
      appVersion: '1.0.0',
      ...(resume && {
        previousGeneration: resume.generation,
        controlResumeSecret: resume.controlResumeSecret
      })
    })
    const challenge = await control.next('host-challenge')
    const bytes = nacl.box.open(
      Buffer.from(String(challenge.ciphertextB64), 'base64'),
      Buffer.from(String(challenge.nonceB64), 'base64'),
      Buffer.from(String(challenge.relayEphemeralPublicKeyB64), 'base64'),
      key.secretKey
    )!
    const transcript = bytes.slice(Buffer.byteLength(domains.challenge) + 5, -32)
    control.send({
      type: 'host-challenge-ack',
      challengeId: challenge.challengeId,
      proofB64: createHmac('sha256', bytes.slice(-32))
        .update(buildHostProofMacInput(transcript, domains))
        .digest('base64')
    })
    const ack = await control.next('host-hello-ack')
    let requests = 0
    const ask = async (type: string, answer: string, relayDeviceId: string, extra = {}) => {
      control.send({ type, reqId: `r${++requests}`, relayDeviceId, ...extra })
      return await control.next(answer)
    }
    // Invites the device and connects as it.
    const phone = async (relayDeviceId: string, headers: Record<string, string> = {}) => {
      const { inviteToken } = await ask('invite-create', 'invite-created', relayDeviceId)
      const client = open(`${base}/v1/connect/${relayHostId}`, {
        authorization: `Bearer ${inviteToken}`,
        ...headers
      })
      sockets.push(client.ws)
      const conn = await control.next('conn-open')
      const data = open(`${base}/v1/host/data/${conn.connId}`, {})
      sockets.push(data.ws)
      await once(data.ws, 'open')
      data.send({
        type: 'host-data-auth',
        v: 1,
        connTicket: conn.connTicket,
        generation: ack.generation
      })
      return { client, hello: await client.next('relay-hello') }
    }
    // How the relay let it in.
    const connect = async (relayDeviceId: string, headers: Record<string, string> = {}) => {
      const { client, hello } = await phone(relayDeviceId, headers)
      return hello.ok ? 'admitted' : (await client.ended()).reason
    }
    return { control, ack, ask, phone, connect }
  }
  return { host, sign, meter, base }
}
