import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import { lazyZodSchema } from '../../../src/shared/schema/lazy-zod-schema'
import {
  deletePairingKeychainItem,
  readPairingKeychainItem,
  writePairingKeychainItem
} from '../host-credentials/pairing-keychain'
import { ComputerKeys } from './computers/computer-keys'
import { appItem, appKey } from '../storage/app-storage-names'

const KEYCHAIN_KEY = appItem('phone-account')
// Without it the keychain is not read. iOS keeps the keychain after the app is deleted; a new install starts signed out.
const IN_USE_KEY = appKey('phone-account-in-use')
// Names the sign-in that ended while the keychain may still hold it. Not secret, and writable when the keychain is not.
const LEFT_KEY = appKey('phone-account-left')

/** A sign-in whose page is open. Stored, as the system may close the app under that page. */
const SignInAttempt = lazyZodSchema(() =>
  z.object({
    state: z.string(),
    nonce: z.string(),
    codeVerifier: z.string(),
    startedAt: z.number()
  })
)
export type SignInAttempt = z.infer<typeof SignInAttempt>

const PhoneSession = lazyZodSchema(() =>
  z.object({
    userId: z.string(),
    email: z.string(),
    accessToken: z.string(),
    refreshToken: z.string(),
    /** By this phone's clock, so one that is set wrong still refreshes in time. */
    refreshedAt: z.number(),
    accessTokenLifeMs: z.number(),
    /** This sign-in's own key pair: what a computer seals its pairing code to. */
    phoneKey: z.object({ publicKeyB64: z.string(), secretKeyB64: z.string() }),
    phonePass: z.object({ token: z.string(), expiresAt: z.number() }).optional(),
    computerKeys: ComputerKeys.optional().catch(undefined)
  })
)
export type PhoneSession = z.infer<typeof PhoneSession>

const PhoneAccountRecord = lazyZodSchema(() =>
  z.object({
    session: PhoneSession.nullable(),
    attempt: SignInAttempt.nullable(),
    /** Refresh tokens of sign-ins that ended here and that the service has not heard of yet. */
    ended: z.array(z.string()),
    /** The phone lost what it had stored, so having no session says nothing about a sign-out. */
    lost: z.literal(true).optional(),
    /** The service ended the last sign-in, and the person has not been told so yet. */
    endedByService: z.literal(true).optional(),
    /** The service knew nothing of a sign-in that ended here, and the person has not been told so yet. */
    signOutUnconfirmed: z.literal(true).optional()
  })
)
type PhoneAccountRecord = z.infer<typeof PhoneAccountRecord>

const Left = lazyZodSchema(() =>
  z.object({ phoneKey: z.string(), endedByService: z.literal(true).optional() })
)

const EMPTY: PhoneAccountRecord = { session: null, attempt: null, ended: [] }

const LOST: PhoneAccountRecord = { ...EMPTY, lost: true }

async function read(): Promise<PhoneAccountRecord> {
  if ((await AsyncStorage.getItem(IN_USE_KEY)) === null) {
    return EMPTY
  }
  const raw = await readPairingKeychainItem(KEYCHAIN_KEY)
  if (raw === null) {
    return LOST
  }
  try {
    return PhoneAccountRecord.parse(JSON.parse(raw))
  } catch {
    // A parse error quotes what it read; keep it out of any log.
    return LOST
  }
}

async function readLeft(): Promise<z.infer<typeof Left> | undefined> {
  const raw = await AsyncStorage.getItem(LEFT_KEY)
  try {
    return raw === null ? undefined : Left.parse(JSON.parse(raw))
  } catch {
    return undefined
  }
}

/** What the keychain holds, without a sign-in that ended before the keychain could take that. */
async function withoutLeft(record: PhoneAccountRecord): Promise<PhoneAccountRecord> {
  const { session } = record
  const left = session && (await readLeft())
  if (!left || left.phoneKey !== session.phoneKey.publicKeyB64) {
    return record
  }
  return left.endedByService
    ? { ...record, session: null, endedByService: true }
    : { ...record, session: null, ended: [...record.ended, session.refreshToken] }
}

async function write(record: PhoneAccountRecord): Promise<void> {
  if (
    record.session ||
    record.attempt ||
    record.ended.length > 0 ||
    record.lost ||
    record.endedByService ||
    record.signOutUnconfirmed
  ) {
    await writePairingKeychainItem(KEYCHAIN_KEY, JSON.stringify(record))
    // Last: set before a write that fails, it would bring back what an earlier install left there.
    await AsyncStorage.setItem(IN_USE_KEY, '1')
    return
  }
  await deletePairingKeychainItem(KEYCHAIN_KEY)
  await AsyncStorage.removeItem(IN_USE_KEY)
}

/** The phone's account as one keychain item, so a sign-in or a sign-out is stored whole or not at all. */
export class PhoneAccountStore {
  private record: PhoneAccountRecord | null = null
  private reading: Promise<boolean> | null = null
  private writes: Promise<void> = Promise.resolve()
  private stored: PhoneAccountRecord | null = null

  /** Empty until `load` has answered true. */
  get current(): PhoneAccountRecord {
    return this.record ?? EMPTY
  }

  /** The sign-in with the newest tokens the keychain has. Newer ones are not used before it does: closing
   *  the app would leave only the token they replaced. */
  get storedSession(): PhoneSession | null {
    const stored = this.stored?.session
    const isCurrent = stored?.phoneKey.publicKeyB64 === this.current.session?.phoneKey.publicKeyB64
    return (isCurrent && stored) || null
  }

  get holdsUnstoredTokens(): boolean {
    return this.current.session?.refreshToken !== this.storedSession?.refreshToken
  }

  signInKey(): string | null | undefined {
    const none = this.record && !this.record.lost ? null : undefined
    return this.current.session?.phoneKey.publicKeyB64 ?? none
  }

  /** False while the keychain can't be read, which says nothing about being signed in; ask again later. */
  load(): Promise<boolean> {
    if (this.record) {
      return Promise.resolve(true)
    }
    this.reading ??= read()
      .then(async (stored) => ({ stored, record: await withoutLeft(stored) }))
      .then(
        ({ stored, record }) => {
          this.record = record
          this.stored = stored
          return true
        },
        () => false
      )
      .finally(() => {
        this.reading = null
      })
    return this.reading
  }

  /** Counts at once, stored or not: a sign-out holds on a phone that can't write. Rejects if it can't. */
  change(change: Partial<PhoneAccountRecord>): Promise<void> {
    // Only a new sign-in or a sign-out settles what was lost.
    const settled = 'session' in change && {
      lost: undefined,
      endedByService: undefined,
      signOutUnconfirmed: undefined
    }
    const next = { ...this.current, ...settled, ...change }
    this.record = next
    const written = this.writes.then(async () => {
      const phoneKey = this.stored?.session?.phoneKey.publicKeyB64
      const leaves = phoneKey !== undefined && phoneKey !== next.session?.phoneKey.publicKeyB64
      if (leaves) {
        const left = JSON.stringify({ phoneKey, endedByService: next.endedByService })
        await AsyncStorage.setItem(LEFT_KEY, left).catch(() => {})
      }
      await write(next)
      this.stored = next
      if (leaves) {
        await AsyncStorage.removeItem(LEFT_KEY).catch(() => {})
      }
    })
    this.writes = written.catch(() => {})
    return written
  }

  /** Stores what an earlier change could not. */
  async settle(): Promise<void> {
    await this.writes
    if (this.stored !== this.record) {
      await this.change({})
    }
  }
}
