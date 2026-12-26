import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import nacl from 'tweetnacl'
import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import {
  APIMES_STUDIO_HOST_PROOF_DOMAINS as domains,
  buildHostChallengePlaintext,
  buildHostProofMacInput,
  buildHostProofTranscript
} from '@apimes-cloud/relay-contract/host-proof-transcript'
import type { RelayConfig } from '../config.js'

const keyHash = z.string().regex(/^[\w-]{43}$/)
const lease = z.object({
  aud: z.literal('apimes-studio-desktop-v1'),
  purpose: z.literal('desktop-lease'),
  deviceClass: z.literal('desktop'),
  scope: z.literal('desktop.remote'),
  sub: z.string().regex(/^\d+$/),
  hostId: z.string().regex(/^[\w-]{16}$/),
  deviceId: keyHash,
  hostKeyHash: keyHash,
  deviceKeyHash: keyHash,
  hostPublicKeyHash: keyHash,
  grantId: z.string().min(1).max(128),
  revision: z.literal(1),
  side: z.enum(['host', 'device']),
  jti: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int()
})
export type DesktopLease = z.infer<typeof lease>
export function binding(id: DesktopLease) {
  return JSON.stringify([
    id.sub,
    id.hostId,
    id.hostKeyHash,
    id.hostPublicKeyHash,
    id.deviceId,
    id.grantId,
    id.revision
  ])
}
const auth = z.object({
  ticket: z.string().max(4096),
  publicKey: keyHash,
  hostPublicKeyB64: z.string().length(44),
  signature: z.string().length(86)
})
const hash = (value: Uint8Array) => createHash('sha256').update(value).digest('base64url')
export async function verifyDesktopLease(
  raw: unknown,
  nonce: string,
  config: RelayConfig,
  jwks: JWTVerifyGetKey
) {
  const a = auth.parse(raw)
  const { payload } = await jwtVerify(a.ticket, jwks, {
    algorithms: ['ES256'],
    issuer: config.authIssuer,
    audience: 'apimes-studio-desktop-v1',
    maxTokenAge: 30
  })
  const id = lease.parse(payload)
  const key = Buffer.from(a.publicKey, 'base64url')
  const host = Buffer.from(a.hostPublicKeyB64, 'base64')
  if (
    id.exp - id.iat > 30 ||
    id.deviceKeyHash !== id.deviceId ||
    hash(key) !== (id.side === 'host' ? id.hostKeyHash : id.deviceKeyHash) ||
    hash(host) !== id.hostPublicKeyHash ||
    id.hostId !== hash(host).slice(0, 16) ||
    host.length !== 32 ||
    !nacl.sign.detached.verify(
      Buffer.from(`apimes-desktop-relay-v1\n${nonce}\n${a.ticket}`),
      Buffer.from(a.signature, 'base64url'),
      key
    )
  ) {
    throw new Error('invalid proof')
  }
  return {
    id,
    ticket: a.ticket,
    proof: id.side === 'host' ? challenge(id, host, config.publicUrl) : null
  }
}
function challenge(id: DesktopLease, hostPublicKey: Uint8Array, relayOrigin: string) {
  const ephemeral = nacl.box.keyPair(),
    challengeNonce = randomBytes(24),
    secret = randomBytes(32)
  const challengeId = randomUUID(),
    issuedAt = Date.now(),
    expiresAt = issuedAt + 5000
  const transcript = buildHostProofTranscript(
    {
      relayOrigin,
      relayEphemeralPublicKey: ephemeral.publicKey,
      challengeNonce,
      challengeId,
      issuedAt,
      expiresAt,
      userId: id.sub,
      profileId: id.grantId,
      organizationId: '',
      relayHostId: id.hostId,
      hostPublicKey,
      assignmentEpoch: id.revision,
      resumeRequested: false
    },
    domains
  )
  const ciphertext = nacl.box(
    buildHostChallengePlaintext(transcript, secret, domains),
    challengeNonce,
    hostPublicKey,
    ephemeral.secretKey
  )
  const expected = createHmac('sha256', secret)
    .update(buildHostProofMacInput(transcript, domains))
    .digest()
  return {
    message: {
      type: 'host-challenge',
      challengeId,
      relayEphemeralPublicKeyB64: Buffer.from(ephemeral.publicKey).toString('base64'),
      nonceB64: challengeNonce.toString('base64'),
      ciphertextB64: Buffer.from(ciphertext).toString('base64'),
      expiresAt
    },
    verify: (value: unknown) =>
      typeof value === 'string' &&
      Date.now() < expiresAt &&
      timingSafeEqual(expected, Buffer.from(value, 'base64'))
  }
}
