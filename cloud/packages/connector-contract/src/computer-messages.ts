import { z } from 'zod'
import { CONNECTOR_LIMITS } from './connector-limits.js'
import { PhonePassSchema } from './phone-pass.js'
import { ShareIdSchema, SharePublicKeySchema } from './share-messages.js'
import { ConnectorHelloWakeOfferSchema } from './wake-messages.js'

// A person's own computers, for a phone signed in to the same Orca account. Each signed-in computer
// registers here, apart from its hello, so one with no bots is listed too. The phone asks to open one;
// the computer answers with the pairing code its QR shows, sealed to a key only that phone holds.
// No request names an account or a sign-in: the cloud reads both from the caller's token, and stamps
// the phone's on what it hands the computer.

const Name = z.string().min(1).max(CONNECTOR_LIMITS.maxDisplayTextLength)
const Time = z.number().int().nonnegative()
// An auth sign-in's id, as auth's session routes take it.
const SessionId = z.string().min(1).max(256)

// Why a computer can't be opened. Codes stay open: a reader shows one it doesn't know as failed.
// expired is the cloud's: nobody answered in time.
export const COMPUTER_REFUSALS = [
  'company_rule',
  'phone_removed',
  'not_this_account',
  'failed',
  'expired',
  // No phone pass, or one that isn't real; pass_expired: refresh the sign-in and ask again.
  'bad_pass',
  'pass_expired',
  // The computer asked its owner about a new phone: they said no, or didn't answer in time.
  'confirm_declined',
  'confirm_timeout',
  // The computer already has as many phones as the plan allows, or its owner turned phone sign-in off.
  'phones_full',
  'phone_access_off',
  // Only from an older computer, whose own switch for direct connections is off.
  'direct_off',
  // To another computer of the account only: its owner removed that computer there; it asks too often;
  // connecting would start the trial nobody was told about; or the account has no plan.
  'computer_removed',
  'too_many',
  'trial_needed',
  'studio_plan_required',
  // The website hasn't said that the asker's key, or the asked computer's own, is this sign-in's.
  'device_unproven',
  'host_unproven'
] as const
export type ComputerRefusal = (typeof COMPUTER_REFUSALS)[number]
const Refusal = z.string().min(1).max(64)

const ComputerFields = {
  name: Name,
  // process.platform, as in the hello.
  platform: z.string().min(1).max(32),
  // Its pairing E2EE key: how the phone knows a computer it already paired by QR.
  publicKey: SharePublicKeySchema,
  // Why no phone can open it now, such as company_rule; absent while one can.
  unavailable: Refusal.optional()
}

// Only offers a merge, never trusted: the same on one install's data folder after it is wiped, and on a
// copied machine. A computer
// without one, or from before it, leaves it out.
const InstallMark = z.string().regex(/^[a-f0-9]{64}$/)
// An Ed25519 key, base64url: what the website's computer pairing knows a computer by.
const DeviceKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const ComputerDetails = {
  installMark: InstallMark.optional().catch(undefined),
  deviceKey: DeviceKey.optional().catch(undefined),
  // It answers another computer's ask; absent from an older one.
  opensToComputers: z.literal(true).optional().catch(undefined)
}

// PUT `${computers}/this`, by a computer: on start, on a change, on a shares_changed wake and at least
// every safetyPollMs. DELETE the same path when it signs out.
export const ComputerRegisterRequestSchema = z.object({
  v: z.literal(1),
  ...ComputerFields,
  ...ComputerDetails
})

// One phone waiting for this computer to open. The computer believes only phonePass on whose phone it
// is; accountId, sessionId and sealKey are what the cloud says.
export const PendingComputerOpenSchema = z.object({
  requestId: ShareIdSchema,
  accountId: z.string().min(1).max(128),
  sessionId: SessionId,
  sealKey: SharePublicKeySchema,
  // As the phone sent it. A computer refuses a request without one.
  phonePass: PhonePassSchema.optional().catch(undefined),
  deviceName: Name.optional(),
  expiresAt: Time
})

// What another computer of the account signed with its own device key, passed on unread: the computer
// asked checks it, and the website checks the account again when the code inside the answer is used.
export const SignedComputerAskSchema = z.object({
  payload: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(4096),
  deviceKey: DeviceKey,
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/)
})
export const PendingComputerAskSchema = z.object({
  requestId: ShareIdSchema,
  accountId: z.string().min(1).max(128),
  ask: SignedComputerAskSchema,
  expiresAt: Time
})

export const ComputerRegisterSchema = z.object({
  v: z.literal(1),
  // The clock expiresAt is on.
  serverNow: Time,
  // Unanswered ones, repeated until answered or expired. One this computer can't read is skipped.
  openRequests: z
    .array(z.unknown())
    .max(CONNECTOR_LIMITS.maxComputerOpenRequests)
    .transform((asks) => asks.flatMap((ask) => PendingComputerOpenSchema.safeParse(ask).data ?? [])),
  // Other computers' asks, apart from the phones', so an older computer never takes one for a phone's.
  // Absent while the cloud passes none on.
  computerAsks: z
    .array(z.unknown())
    .max(CONNECTOR_LIMITS.maxComputerOpenRequests)
    .transform((asks) => asks.flatMap((ask) => PendingComputerAskSchema.safeParse(ask).data ?? []))
    .optional(),
  // The phone sign-ins this computer once answered with a code that have ended, newest first. Required:
  // an answer without it doesn't count as having heard from the cloud. A full list may leave some out:
  // if it holds none from an earlier answer, the computer drops every signed-in phone.
  removedSessionIds: z.array(SessionId).max(CONNECTOR_LIMITS.maxRemovedPhoneSessions),
  // The same for teammates' phones let into a shared agent; a cloud that doesn't follow them leaves it out.
  removedShareSessionIds: z.array(SessionId).max(CONNECTOR_LIMITS.maxRemovedPhoneSessions).optional(),
  // As a hello's, for a computer with no connector.
  wake: ConnectorHelloWakeOfferSchema
})

// computerId: minted by the cloud and kept across registers; never the machine id, which names a host.
export const ListedComputerSchema = z.object({
  computerId: ShareIdSchema,
  ...ComputerFields,
  // The mark is left out for good once two computers that carry it both ran, such as a copied machine.
  ...ComputerDetails,
  // Set then, so a reader never takes one for the other by its name either.
  copied: z.literal(true).optional().catch(undefined),
  online: z.boolean(),
  // Set while it holds a connection; `online` without it is only a guess from when it was last active.
  connected: z.literal(true).optional().catch(undefined),
  lastActiveAt: Time
})

// GET `${computers}`, by a phone, or by a computer while the cloud passes its asks on. A computer stays listed until it signs out. A row this phone can't
// read is skipped; a list with no readable row is refused, so it never reads as having no computers.
export const ComputersSchema = z.object({
  v: z.literal(1),
  // The clock lastActiveAt is on.
  serverNow: Time,
  computers: z
    .array(z.unknown())
    .max(CONNECTOR_LIMITS.maxComputers)
    .refine((rows) => !rows.length || rows.some((row) => ListedComputerSchema.safeParse(row).success))
    .transform((rows) => rows.flatMap((row) => ListedComputerSchema.safeParse(row).data ?? []))
})

// POST `${computers}/<computer id>/open`, by a phone, with its newest pass and the key that names. A
// repeat with the same key while it waits answers the same requestId and keeps the newer pass.
export const ComputerOpenAskSchema = z.object({
  v: z.literal(1),
  sealKey: SharePublicKeySchema,
  phonePass: PhonePassSchema.optional(),
  deviceName: Name.optional()
})
// The same POST by another computer of the account. A newer ask replaces the one it had waiting.
export const ComputerAskSchema = z.object({ v: z.literal(1), ask: SignedComputerAskSchema })
export const ComputerOpenAskedSchema = z.object({
  requestId: ShareIdSchema,
  serverNow: Time,
  expiresAt: Time.optional()
})

// PUT `${computers}/opens/<request id>`, by the computer, once: the sealed code, or why not.
const Opened = z.object({
  v: z.literal(1),
  state: z.literal('opened'),
  sealedCode: z.string().min(1).max(CONNECTOR_LIMITS.maxShareOfferChars)
})
const Refused = z.object({ v: z.literal(1), state: z.literal('refused'), reason: Refusal })
export const ComputerOpenAnswerSchema = z.discriminatedUnion('state', [Opened, Refused])

// GET the same path, by the phone that asked; `?wait=1` holds it until answered, 15 s at most.
export const ComputerOpenStateSchema = z.discriminatedUnion('state', [
  z.object({ v: z.literal(1), state: z.literal('waiting') }),
  Opened,
  Refused
])

// request_closed: already answered, or expired. wrong_client: a computer's token on a phone's route,
// or the reverse.
export const COMPUTER_ERRORS = [
  'unknown_computer',
  'unknown_request',
  'request_closed',
  'wrong_client',
  // The computer asked runs an app from before computers opened each other.
  'computer_outdated'
] as const

export type ComputerRegisterRequest = z.infer<typeof ComputerRegisterRequestSchema>
export type ComputerRegister = z.infer<typeof ComputerRegisterSchema>
export type PendingComputerOpen = z.infer<typeof PendingComputerOpenSchema>
export type Computers = z.infer<typeof ComputersSchema>
export type SignedComputerAsk = z.infer<typeof SignedComputerAskSchema>
export type PendingComputerAsk = z.infer<typeof PendingComputerAskSchema>
export type ComputerOpenAsk = z.infer<typeof ComputerOpenAskSchema>
export type ComputerOpenAsked = z.infer<typeof ComputerOpenAskedSchema>
export type ComputerOpenAnswer = z.infer<typeof ComputerOpenAnswerSchema>
export type ComputerOpenState = z.infer<typeof ComputerOpenStateSchema>
export type ComputerError = (typeof COMPUTER_ERRORS)[number]
