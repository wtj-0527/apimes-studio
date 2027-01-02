import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { z } from 'zod'
import type { CredentialReservation } from '../credentials/credential-store.js'

// The relay that schedules keeps every account and pairing. A forwarder only carries bytes: it asks
// the scheduler about each credential over HTTPS, with one key that can do nothing else.

/** The forwarder's name in assignments and account reports. */
export const FORWARDER_CELL_ID = 'hk'
export const FORWARDER_PATH = '/v1/forwarder/'
/** On a phone connection one relay carries over to the other, so it is carried at most once. */
export const RELAY_HOP_HEADER = 'x-apimes-relay-hop'
const RELAY_HOP_SOURCE_HEADER = 'x-apimes-relay-hop-source'

export const FORWARDER_TIMING = {
  // Under the 4 s an idle HTTP connection lives, so questions find one open.
  heartbeatMs: 3_000,
  probeMs: 10_000,
  // How long the forwarder may be unreachable before everyone goes back.
  unhealthyMs: 45_000,
  requestMs: 5_000
}
export type ForwarderTiming = typeof FORWARDER_TIMING

const id = z.string().min(1).max(256)
const hostId = z.string().regex(/^[A-Za-z0-9_-]{16}$/)
const count = z.number().int().nonnegative()
const identity = z.object({ userId: id, relayHostId: hostId })
const device = identity.extend({ relayDeviceId: id })
const reservation = device.extend({
  credentialKind: z.enum(['invite', 'resume']),
  tokenHash: id,
  reservationId: id,
  leaseExpiresAt: count,
  acceptedCredentialVersion: count.optional(),
  acceptedAs: z.enum(['current', 'grace']).optional(),
  resumeExpiresAt: count.optional(),
  graceExpiresAt: count.optional()
})

/** What a forwarder may ask, and nothing more. */
export const FORWARDER_REQUESTS = {
  heartbeat: z.object({
    controls: z.array(identity).max(10_000),
    evidence: z
      .object({
        boot: z.string().uuid().optional(),
        generation: z.string().uuid(),
        sealed: z.boolean(),
        digest: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        receipt: z
          .object({ generation: z.string(), cell: z.string(), sequence: count, sha256: z.string() })
          .nullish()
      })
      .optional(),
    trafficCounter: count,
    /** It carries links between computers too; older ones do not say. */
    desktop: z.boolean().optional()
  }),
  admit: z.object({ relayHostId: hostId, credential: id }),
  verify: identity.extend({ assignmentEpoch: count }),
  recordBasis: reservation.extend({
    basisConnId: id,
    owningControlGeneration: count,
    deadline: count
  }),
  failReservation: reservation,
  recordDirect: device.extend({
    directAuthId: id,
    owningControlGeneration: count,
    deadline: count
  }),
  install: device.extend({
    reqId: id,
    newResumeTokenHash: id,
    expectedCurrentHash: id.optional(),
    owningControlGeneration: count,
    authorization: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('relay-basis'), basisConnId: id }),
      z.object({ mode: z.literal('authenticated-direct'), directAuthId: id })
    ]),
    appKey: id.optional()
  }),
  installStatus: device.extend({ reqId: id }),
  confirmResume: identity.extend({ reqId: id, basisConnId: id, owningControlGeneration: count }),
  deactivateBasis: z.object({ basisConnId: id }),
  createInvite: device,
  revoke: device,
  declareShareDevice: device,
  isShareDevice: device
}

const bytes = z.number().nonnegative().optional()
export const ForwarderUsageSchema = z.object({
  user_id: z.string(),
  bytes,
  desktop_bytes: bytes
})
export type ForwarderUsage = z.infer<typeof ForwarderUsageSchema>
/** A report's number in one run of the forwarder, and the last one it knows was counted. */
export const ForwarderBatchSchema = z.object({ run: id, number: count, confirmed: count })
export type ForwarderBatch = z.infer<typeof ForwarderBatchSchema>

export type ForwarderOp = keyof typeof FORWARDER_REQUESTS
export type ForwarderRequest<Op extends ForwarderOp> = z.infer<(typeof FORWARDER_REQUESTS)[Op]>

export type HeartbeatAnswer = {
  maintenance?: boolean
  /** Computers that belong elsewhere now. */
  leave: { userId: string; relayHostId: string }[]
  maxShareDevicesPerAccount: number
  takesShareDevices: boolean
}
/** `moved`: the phone asks again where its computer is. `bridge`: it did and came back, so carry it. */
export type AdmitAnswer =
  | { kind: 'reserved'; reservation: CredentialReservation }
  | { kind: 'busy' | 'invalid' | 'moved' | 'bridge' }

export function sameSecret(left: string, right: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(left), digest(right))
}

const hopProof = (key: string) => createHmac('sha256', key).update('relay-hop').digest('base64url')

export function hopHeaders(key: string, source: string): Record<string, string> {
  return { [RELAY_HOP_HEADER]: hopProof(key), [RELAY_HOP_SOURCE_HEADER]: source }
}

/** The address the other relay says the phone dialed from. It picks a phone's limit, never the hop's. */
export function hopSource(keys: readonly string[], headers: IncomingHttpHeaders): string | undefined {
  const proof = headers[RELAY_HOP_HEADER]
  const source = headers[RELAY_HOP_SOURCE_HEADER]
  return typeof proof === 'string' &&
    typeof source === 'string' &&
    keys.some((key) => sameSecret(proof, hopProof(key)))
    ? `hop:${source.slice(0, 64)}`
    : undefined
}
