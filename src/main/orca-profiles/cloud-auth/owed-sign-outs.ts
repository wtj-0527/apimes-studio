// Signing out ends this computer's sign-in here at once. What the service must still hear of it is
// kept, sealed, until it answers, so signing out offline leaves no sign-in alive on the server.
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { getSecretStore, hasSecretStore } from '#shared/secure-storage/secret-store'
import { renameFileWithWindowsRetryAsync } from '#shared/file-write/windows-retry-file-operations'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { revokeOrcaCloudSession } from './profile-cloud-client'

const FILENAME = 'apimes-studio-owed-sign-outs.json.enc'
const TIMEOUT_MS = 20_000
const FIRST_RETRY_MS = 30_000
const MAX_RETRY_MS = 60 * 60_000
// A sign-in nobody renews ends by itself after this.
const MAX_AGE_MS = 60 * 24 * 60 * 60_000
const MAX_OWED = 20

const Owed = lazyZodSchema(() =>
  z.object({
    at: z.number(),
    session: z
      .object({ logoutEndpoint: z.string(), accessToken: z.string(), refreshToken: z.string() })
      .optional(),
    deviceKey: z.object({ revokeEndpoint: z.string(), key: z.string() }).optional()
  })
)

export type OwedSignOut = z.infer<typeof Owed>
export type OwedDeviceKey = NonNullable<OwedSignOut['deviceKey']>

type State = {
  owed: OwedSignOut[]
  running: Promise<void> | null
  retry: ReturnType<typeof setTimeout> | null
  retryMs: number
  /** Writes in order, so an older list never lands last. */
  saving: Promise<void>
}

const states = new Map<string, Promise<State>>()

async function read(path: string): Promise<OwedSignOut[]> {
  const raw = await readFile(path, 'utf8').catch(() => null)
  if (raw === null || !hasSecretStore() || !getSecretStore().isEncryptionAvailable()) {
    return []
  }
  try {
    const { ciphertext } = z.object({ ciphertext: z.string() }).parse(JSON.parse(raw))
    const text = getSecretStore().decryptString(Buffer.from(ciphertext, 'base64'))
    return z.array(Owed).parse(JSON.parse(text))
  } catch {
    console.warn('[orca-account] Could not read the sign-outs still to be sent')
    return []
  }
}

function stateOf(userDataPath: string): Promise<State> {
  let state = states.get(userDataPath)
  if (!state) {
    state = read(join(userDataPath, FILENAME)).then((owed) => ({
      owed,
      running: null,
      retry: null,
      retryMs: FIRST_RETRY_MS,
      saving: Promise.resolve()
    }))
    states.set(userDataPath, state)
  }
  return state
}

function save(userDataPath: string, state: State): Promise<void> {
  state.saving = state.saving.then(() => write(userDataPath, state.owed))
  return state.saving
}

async function write(userDataPath: string, owed: readonly OwedSignOut[]): Promise<void> {
  const path = join(userDataPath, FILENAME)
  try {
    if (owed.length === 0) {
      await rm(path, { force: true })
    } else if (hasSecretStore() && getSecretStore().isEncryptionAvailable()) {
      // Never in plaintext: without a seal it is kept in memory only.
      const sealed = getSecretStore().encryptString(JSON.stringify(owed))
      const contents = JSON.stringify({ version: 1, ciphertext: sealed.toString('base64') })
      const staged = `${path}.${process.pid}.tmp`
      await writeFile(staged, contents, { mode: 0o600 })
      await renameFileWithWindowsRetryAsync(staged, path)
    }
  } catch {
    console.warn('[orca-account] Could not save the sign-outs still to be sent')
  }
}

export async function oweSignOut(
  userDataPath: string,
  what: Omit<OwedSignOut, 'at'>
): Promise<void> {
  if (!what.session && !what.deviceKey) {
    return
  }
  const state = await stateOf(userDataPath)
  state.owed = [...state.owed, { at: Date.now(), ...what }].slice(-MAX_OWED)
  state.retryMs = FIRST_RETRY_MS
  await save(userDataPath, state)
}

async function sendSession(session: NonNullable<OwedSignOut['session']>): Promise<boolean> {
  try {
    await revokeOrcaCloudSession(session, session)
    return true
  } catch {
    return false
  }
}

async function sendDeviceKey({ revokeEndpoint, key }: OwedDeviceKey): Promise<boolean> {
  try {
    const response = await mainSessionFetch(revokeEndpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    // 404: already signed out, or a pasted key, which is not this device's to end.
    return response.ok || response.status === 404
  } catch {
    return false
  }
}

async function sendAll(userDataPath: string, state: State): Promise<void> {
  const tried = new Set<OwedSignOut>()
  for (;;) {
    const next = state.owed.find((item) => !tried.has(item))
    if (!next) {
      return
    }
    tried.add(next)
    const expired = Date.now() - next.at > MAX_AGE_MS
    const [session, deviceKey] = await Promise.all([
      !next.session || expired || sendSession(next.session),
      !next.deviceKey || expired || sendDeviceKey(next.deviceKey)
    ])
    if (session) {
      delete next.session
    }
    if (deviceKey) {
      delete next.deviceKey
    }
    if (session || deviceKey) {
      state.owed = state.owed.filter((item) => item.session || item.deviceKey)
      await save(userDataPath, state)
    }
  }
}

/** Sends what is owed, and keeps trying in the background, ever less often, until it was heard. */
export async function settleOwedSignOuts(userDataPath: string): Promise<void> {
  const state = await stateOf(userDataPath)
  if (state.retry) {
    clearTimeout(state.retry)
    state.retry = null
  }
  state.running ??= sendAll(userDataPath, state).finally(() => {
    state.running = null
    if (state.owed.length > 0 && !state.retry) {
      state.retry = setTimeout(() => void settleOwedSignOuts(userDataPath), state.retryMs)
      state.retry.unref?.()
      state.retryMs = Math.min(state.retryMs * 2, MAX_RETRY_MS)
    }
  })
  return state.running
}
