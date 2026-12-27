// Guards the official-app check: only a device the owner's desktop declared may skip it.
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
import { expect, it, onTestFinished } from 'vitest'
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

async function fixture(env: Record<string, string> = { APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED: 'true' }) {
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
  const key = nacl.box.keyPair()
  const relayHostId = createHash('sha256').update(key.publicKey).digest('base64url').slice(0, 16)
  const sign = (claims: object) =>
    new SignJWT({ prof: 'p', relayHostId, purpose: 'host-control', ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: 'k' })
      .setIssuer(issuer)
      .setAudience('apimes-studio-relay')
      .setSubject('7')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
  const sockets: WebSocket[] = []
  onTestFinished(async () => {
    sockets.forEach((ws) => ws.terminate())
    server.close()
    jwks.closeAllConnections()
    jwks.close()
    await database.close()
  })
  const host = async (capabilities: string, claims: object = { shareDevices: true }) => {
    const bearer = await sign(claims)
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
      appVersion: '1.0.0'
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
    // Invites the device, connects as it, and answers how the relay let it in.
    const connect = async (relayDeviceId: string, headers: Record<string, string> = {}) => {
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
      const hello = await client.next('relay-hello')
      return hello.ok ? 'admitted' : (await client.ended()).reason
    }
    return { control, ask, connect }
  }
  return { host, sign }
}

it('lets in a declared computer without the app check, and nothing else', async () => {
  const { host } = await fixture()
  const { control, ask, connect } = await host('share-devices-v1')
  expect(await control.next('share-device-offer')).toEqual({ type: 'share-device-offer', v: 1 })
  const declared = await ask('share-device-declare', 'share-device-declared', 'mate-pc', { v: 1 })
  expect(declared).toEqual({ type: 'share-device-declared', v: 1, reqId: 'r1' })
  expect(await connect('mate-pc')).toBe('admitted')

  const refused = await connect('phone-1')
  expect(refused).toMatch(/attest/i)
  // A declared device that names itself a phone still needs the official app.
  await ask('share-device-declare', 'share-device-declared', 'mate-phone', { v: 1 })
  expect(await connect('mate-phone', { 'x-apimes-phone-install': 'i'.repeat(32) })).toBe(refused)
  // Declaring one device says nothing about another.
  expect(await connect('phone-2')).toBe(refused)
})

it('offers nothing to a desktop that does not know share devices', async () => {
  const { host } = await fixture()
  const { control, ask } = await host('pending-conn-details')
  await ask('invite-create', 'invite-created', 'phone-1')
  expect(control.frames).toEqual([])
})

it('takes share devices only while the relay and the account have them on', async () => {
  const refusal = async (at: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['host']>>) =>
    (await at.ask('share-device-declare', 'control-error', 'mate-pc', { v: 1 })).code
  const off = await (await fixture({})).host('share-devices-v1')
  expect(await refusal(off)).toBe('share_devices_unavailable')
  expect(off.control.frames).toEqual([])
  const { host, sign } = await fixture()
  const other = await host('share-devices-v1', {})
  expect(await refusal(other)).toBe('share_devices_unavailable')
  expect(other.control.frames).toEqual([])
  other.control.ws.terminate()
  // Turned off for the account while connected: the renewed token no longer says so.
  const on = await host('share-devices-v1')
  await on.control.next('share-device-offer')
  await on.ask('share-device-declare', 'share-device-declared', 'mate-pc', { v: 1 })
  on.control.send({ type: 'auth-refresh', relayJwt: await sign({}) })
  const declare = { type: 'share-device-declare', v: 1, reqId: 'late', relayDeviceId: 'mate-pc' }
  const refused = () => {
    on.control.send(declare)
    return on.control.frames.find((frame) => frame.type === 'control-error')?.code
  }
  await expect.poll(refused).toBe('share_devices_unavailable')
})
