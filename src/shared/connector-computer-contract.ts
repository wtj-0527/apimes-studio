// Mirror of cloud/packages/connector-contract/src/computer-messages.ts for the computer and the phone app.
// Copies, not imports: the CLI compiles src/shared with rootDir src, so it can't reach cloud files.
import * as z from 'zod'
import { CONNECTOR_PATHS } from './connectors/connector-cloud-paths'
import { lazyZodSchema } from './schema/lazy-zod-schema'

const MAX_COMPUTERS = 100
const MAX_OPEN_REQUESTS = 20
export const MAX_REMOVED_SESSIONS = 200

const Id = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{1,128}$/))
const Name = lazyZodSchema(() => z.string().min(1).max(200))
const Time = lazyZodSchema(() => z.number().int().nonnegative())
const PhonePass = lazyZodSchema(() => z.string().min(1).max(4096))
export const SessionId = lazyZodSchema(() => z.string().min(1).max(256))
// wss only; plain ws only to loopback, for local runs (the contract's WakeUrlSchema).
const WakeUrl = lazyZodSchema(() =>
  z
    .url()
    .max(2048)
    .refine((url) => /^wss:|^ws:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/?#]|$)/i.test(url))
)
const Reason = lazyZodSchema(() => z.string().min(1).max(64))
// Canonical padded base64 of 32 bytes (the contract's CANONICAL_KEY_B64).
const PublicKey = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/))

/** Why a computer can't be opened; a reader shows a code it doesn't know as failed. */
export type ComputerRefusal =
  | 'company_rule'
  | 'phone_removed'
  | 'not_this_account'
  | 'failed'
  | 'expired'
  | 'bad_pass'
  | 'pass_expired'
  | 'confirm_declined'
  | 'confirm_timeout'
  | 'phones_full'
  // Only from an older computer, whose own switch for phones is off.
  | 'phone_access_off'
  // Only from an older computer, whose own switch for direct connections is off.
  | 'direct_off'
  // Only to another computer of the account.
  | 'computer_removed'
  | 'too_many'
  | 'trial_needed'
  | 'studio_plan_required'
  | 'device_unproven'
  | 'host_unproven'

// Merges rows and never authorizes: the same for one install's data folder after it is wiped.
const InstallMark = lazyZodSchema(() => z.string().regex(/^[a-f0-9]{64}$/))
// Ed25519, base64url: what the website's computer pairing knows a computer by.
const DeviceKey = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{43}$/))

export type ComputerDetails = {
  installMark?: string
  deviceKey?: string
  opensToComputers?: true
}

/** PUT `${computers}/this`: this computer, as the account's phones list it. */
export type ComputerRegisterRequest = {
  v: 1
  name: string
  platform: string
  publicKey: string
  unavailable?: ComputerRefusal
} & ComputerDetails

export const PendingComputerOpenSchema = lazyZodSchema(() =>
  z.object({
    requestId: Id,
    accountId: z.string().min(1).max(128),
    sessionId: SessionId,
    sealKey: PublicKey,
    phonePass: PhonePass.optional().catch(undefined),
    deviceName: Name.optional(),
    expiresAt: Time
  })
)
export type PendingComputerOpen = z.infer<typeof PendingComputerOpenSchema>

const SignedComputerAskSchema = lazyZodSchema(() =>
  z.object({
    payload: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .max(4096),
    deviceKey: DeviceKey,
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/)
  })
)
export type SignedComputerAsk = z.infer<typeof SignedComputerAskSchema>

const PendingComputerAskSchema = lazyZodSchema(() =>
  z.object({
    requestId: Id,
    accountId: z.string().min(1).max(128),
    ask: SignedComputerAskSchema,
    expiresAt: Time
  })
)
export type PendingComputerAsk = z.infer<typeof PendingComputerAskSchema>

export const ComputerRegisterSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    serverNow: Time,
    // One this computer can't read is skipped.
    openRequests: z
      .array(z.unknown())
      .max(MAX_OPEN_REQUESTS)
      .transform((asks) =>
        asks.flatMap((ask) => PendingComputerOpenSchema.safeParse(ask).data ?? [])
      ),
    // Other computers' asks, apart from the phones'.
    computerAsks: z
      .array(z.unknown())
      .max(MAX_OPEN_REQUESTS)
      .transform((asks) =>
        asks.flatMap((ask) => PendingComputerAskSchema.safeParse(ask).data ?? [])
      )
      .optional()
      .catch(undefined),
    removedSessionIds: z.array(SessionId).max(MAX_REMOVED_SESSIONS),
    // Teammates' phones, let into a shared agent; an older cloud leaves it out, which is not empty. Read
    // by its own reader (teammate-phones.ts), so a broken one never costs the rest of the answer.
    removedShareSessionIds: z.unknown().optional(),
    wake: z
      .object({
        wakeUrl: WakeUrl,
        safetyPollMs: z.number().int().min(30_000).max(240_000)
      })
      .optional()
      .catch(undefined)
  })
)

const ListedComputerSchema = lazyZodSchema(() =>
  z.object({
    computerId: Id,
    name: Name,
    platform: z.string().min(1).max(32),
    publicKey: PublicKey,
    unavailable: Reason.optional(),
    online: z.boolean(),
    // It holds a connection now; `online` alone may only mean that it was active minutes ago.
    connected: z.literal(true).optional().catch(undefined),
    // Unreadable, it must not cost the row.
    lastActiveAt: Time.optional().catch(undefined),
    installMark: InstallMark.optional().catch(undefined),
    deviceKey: DeviceKey.optional().catch(undefined),
    opensToComputers: z.literal(true).optional().catch(undefined),
    // Two computers with its mark both ran, so it is never another one after its data was wiped.
    copied: z.literal(true).optional().catch(undefined)
  })
)

export type ListedComputer = z.infer<typeof ListedComputerSchema>

const KeyedRowSchema = lazyZodSchema(() => z.object({ publicKey: PublicKey }))

/**
 * GET `${computers}`, by a phone or a computer. `unreadableKeys` are on the account though the rest of
 * their row can't be read; `complete` is false when not even the key can, as then one more computer is
 * on it.
 */
export const ComputersSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      serverNow: Time,
      computers: z.array(z.unknown()).max(MAX_COMPUTERS)
    })
    .transform(({ serverNow, computers: rows }) => {
      const computers = rows.flatMap((row) => ListedComputerSchema.safeParse(row).data ?? [])
      const keys = rows.flatMap((row) => KeyedRowSchema.safeParse(row).data?.publicKey ?? [])
      const readable = new Set(computers.map((one) => one.publicKey))
      return {
        serverNow,
        computers,
        unreadableKeys: keys.filter((key) => !readable.has(key)),
        complete: keys.length === rows.length
      }
    })
)
export type ComputersAnswer = z.infer<typeof ComputersSchema>

/** POST `${computers}/<computer id>/open`, by a phone. */
export type ComputerOpenAsk = { v: 1; sealKey: string; phonePass?: string; deviceName?: string }
/** The same POST by another computer of the account. */
export type ComputerAsk = { v: 1; ask: SignedComputerAsk }
export const ComputerOpenAskedSchema = lazyZodSchema(() =>
  z.object({ requestId: Id, serverNow: Time, expiresAt: Time.optional() })
)

/** PUT `${computers}/opens/<request id>`, by the computer. */
export type ComputerOpenAnswer =
  | { v: 1; state: 'opened'; sealedCode: string }
  | { v: 1; state: 'refused'; reason: ComputerRefusal }

/** GET the same path, by whoever asked. */
export const ComputerOpenStateSchema = lazyZodSchema(() =>
  z.discriminatedUnion('state', [
    z.object({ v: z.literal(1), state: z.literal('waiting') }),
    z.object({
      v: z.literal(1),
      state: z.literal('opened'),
      sealedCode: z
        .string()
        .min(1)
        .max(8 * 1024)
    }),
    z.object({ v: z.literal(1), state: z.literal('refused'), reason: Reason })
  ])
)

export const THIS_COMPUTER_PATH = `${CONNECTOR_PATHS.computers}/this`

export function computerOpenPath(requestId: string): string {
  return `${CONNECTOR_PATHS.computers}/opens/${encodeURIComponent(requestId)}`
}

export function computerAskPath(computerId: string): string {
  return `${CONNECTOR_PATHS.computers}/${encodeURIComponent(computerId)}/open`
}
