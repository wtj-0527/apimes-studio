// Signing out ends this computer's sign-in here at once. What the service must still hear of it is
// kept, sealed, until it answers, so signing out offline leaves no sign-in alive on the server.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { createListenerSet } from '#shared/collections/listener-set'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { getSecretStore, hasSecretStore } from '#shared/secure-storage/secret-store'
import { renameFileWithWindowsRetryAsync } from '#shared/file-write/windows-retry-file-operations'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { revokeOrcaCloudSession } from './profile-cloud-client'
import { OrcaCloudRequestError } from './profile-cloud-request-error'

/** One file each, so none is lost with another that cannot be read or written. */
const FOLDER = 'apimes-studio-owed-sign-outs'
const SUFFIX = '.json'
const TIMEOUT_MS = 20_000
const FIRST_RETRY_MS = 30_000
const MAX_RETRY_MS = 60 * 60_000

const Owed = lazyZodSchema(() =>
  z.object({
    session: z
      .object({ logoutEndpoint: z.string(), accessToken: z.string(), refreshToken: z.string() })
      .optional(),
    deviceKey: z.object({ revokeEndpoint: z.string(), key: z.string() }).optional()
  })
)
const OwedFile = lazyZodSchema(() =>
  z.object({
    keyHash: z.string().optional(),
    ciphertext: z.string().optional(),
    unknown: z.boolean().optional()
  })
)
const DeviceRevoked = lazyZodSchema(() => z.object({ revoked: z.literal(true) }))
const NoSuchDevice = lazyZodSchema(() => z.object({ error: z.literal('invalid_token') }))

export type OwedSignOut = z.infer<typeof Owed>
export type OwedDeviceKey = NonNullable<OwedSignOut['deviceKey']>

type Item = OwedSignOut & {
  /** Names the key that was signed out without holding it. */
  keyHash?: string
  /** On disk with its credentials. */
  sealed: boolean
  /** The service knows nothing of the session. */
  unknown?: boolean
  /** What is on disk and can't be opened now; empty when it can't be read at all. */
  locked?: string
  /** The service may still have this sign-in, and only the person can end it there. */
  unsure: boolean
}

type State = {
  items: Map<string, Item>
  running: Promise<void> | null
  retry: ReturnType<typeof setTimeout> | null
  retryMs: number
  /** What `unsentSignOutId` last said. */
  shown: string | undefined
}

const states = new Map<string, State>()
const unsentChanged = createListenerSet()
export const onUnsentSignOutChanged = unsentChanged.subscribe

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex')
const holdsCredentials = (item: Item): boolean => Boolean(item.session || item.deviceKey)

function stateOf(userDataPath: string): State {
  let state = states.get(userDataPath)
  if (!state) {
    state = {
      items: new Map(),
      running: null,
      retry: null,
      retryMs: FIRST_RETRY_MS,
      shown: undefined
    }
    states.set(userDataPath, state)
  }
  return state
}

function show(userDataPath: string, state: State): void {
  const unsent = unsentSignOutId(userDataPath)
  if (unsent !== state.shown) {
    state.shown = unsent
    unsentChanged.notify()
  }
}

/** Names the latest sign-out the service may not have heard of, and that will not reach it by itself. */
export function unsentSignOutId(userDataPath: string): string | undefined {
  const items = [...(states.get(userDataPath)?.items ?? [])]
  return items
    .filter(([, item]) => item.unsure)
    .map(([id]) => id)
    .toSorted()
    .at(-1)
}

async function readItem(path: string): Promise<Item | null> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    const gone = error instanceof Error && 'code' in error && error.code === 'ENOENT'
    return gone ? null : { sealed: true, locked: '', unsure: true }
  }
  let file: z.infer<typeof OwedFile> = {}
  try {
    file = OwedFile.parse(JSON.parse(raw))
    const { ciphertext, keyHash, unknown } = file
    if (ciphertext === undefined) {
      return { keyHash, sealed: false, unknown: true, unsure: true }
    }
    const text = getSecretStore().decryptString(Buffer.from(ciphertext, 'base64'))
    const { session, deviceKey } = Owed.parse(JSON.parse(text))
    // Without its name the key was chosen again while the file could not be opened.
    const key = keyHash ? { deviceKey } : {}
    return { session, ...key, keyHash, unknown, sealed: true, unsure: unknown === true }
  } catch {
    // Left as it is: a keychain that is locked now may open later.
    const { ciphertext: locked = '', keyHash, unknown } = file
    return { keyHash, unknown, sealed: true, locked, unsure: true }
  }
}

async function load(userDataPath: string, state: State): Promise<void> {
  const folder = join(userDataPath, FOLDER)
  const names = await readdir(folder).catch(() => [])
  for (const name of names.filter((each) => each.endsWith(SUFFIX))) {
    const id = name.slice(0, -SUFFIX.length)
    const known = state.items.get(id)
    if (!known || known.locked !== undefined) {
      const item = await readItem(join(folder, name))
      if (item) {
        state.items.set(id, item)
      }
    }
  }
  show(userDataPath, state)
}

/** Never with a credential in plaintext: what can't be sealed is saved without it. */
function sealedContents({ session, deviceKey, keyHash, unknown, locked }: Item): string | null {
  if (locked) {
    return JSON.stringify({ version: 1, keyHash, unknown, ciphertext: locked })
  }
  if (!session && !deviceKey) {
    return null
  }
  try {
    if (hasSecretStore() && getSecretStore().isEncryptionAvailable()) {
      const sealed = getSecretStore().encryptString(JSON.stringify({ session, deviceKey }))
      return JSON.stringify({ version: 1, keyHash, unknown, ciphertext: sealed.toString('base64') })
    }
  } catch {
    // As without a keychain.
  }
  return null
}

async function save(userDataPath: string, id: string, item: Item): Promise<void> {
  const folder = join(userDataPath, FOLDER)
  const path = join(folder, `${id}${SUFFIX}`)
  try {
    if (!holdsCredentials(item) && !item.unsure) {
      await rm(path, { force: true })
      return
    }
    const sealed = sealedContents(item)
    if (!sealed && item.sealed && (holdsCredentials(item) || item.locked !== undefined)) {
      // The file still has all of it.
      return
    }
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const staged = `${path}.${process.pid}.tmp`
    const contents = sealed ?? JSON.stringify({ version: 1, keyHash: item.keyHash })
    await writeFile(staged, contents, { mode: 0o600 })
    await renameFileWithWindowsRetryAsync(staged, path)
    item.sealed = sealed !== null
  } catch {
    console.warn('[orca-account] Could not save a sign-out still to be sent')
  }
}

/** `unopened`: a session was here too that could not be read, so only the person can end it. */
export async function oweSignOut(
  userDataPath: string,
  what: OwedSignOut,
  unopened = false
): Promise<void> {
  if (!what.session && !what.deviceKey && !unopened) {
    return
  }
  const state = stateOf(userDataPath)
  const item: Item = {
    ...what,
    ...(what.deviceKey ? { keyHash: hashOf(what.deviceKey.key) } : {}),
    sealed: false,
    unknown: unopened || undefined,
    unsure: unopened
  }
  const id = `${Date.now()}-${randomUUID()}`
  state.items.set(id, item)
  state.retryMs = FIRST_RETRY_MS
  await save(userDataPath, id, item)
}

/** Whether this key was signed out here and the service may still take it. */
export async function isSignedOutKey(userDataPath: string, key: string): Promise<boolean> {
  const state = stateOf(userDataPath)
  await load(userDataPath, state)
  const hash = hashOf(key)
  return [...state.items.values()].some((item) => item.keyHash === hash)
}

/** The person signed in here again: with `key`, when they chose one, which must then stay valid. */
export async function signedInAgain(userDataPath: string, key?: string): Promise<void> {
  const state = stateOf(userDataPath)
  await load(userDataPath, state)
  const hash = key && hashOf(key)
  for (const [id, item] of state.items) {
    const chosen = item.keyHash !== undefined && item.keyHash === hash
    if (chosen) {
      delete item.deviceKey
      delete item.keyHash
    }
    const settled = item.locked === undefined && !holdsCredentials(item)
    if (settled) {
      item.unsure = false
    } else if (!chosen) {
      continue
    }
    await save(userDataPath, id, item)
    if (settled) {
      state.items.delete(id)
    }
  }
  show(userDataPath, state)
}

/** `unheard` unless the service itself answered; a proxy or a login page says nothing about it. */
type Answer = 'ended' | 'unknown' | 'unheard'

async function sendSession(session: NonNullable<OwedSignOut['session']>): Promise<Answer> {
  try {
    return (await revokeOrcaCloudSession(session, session)) ? 'ended' : 'unheard'
  } catch (error) {
    return error instanceof OrcaCloudRequestError &&
      error.statusCode === 401 &&
      error.errorCode === 'unknown_refresh_token'
      ? 'unknown'
      : 'unheard'
  }
}

async function sendDeviceKey({ revokeEndpoint, key }: OwedDeviceKey): Promise<Answer> {
  try {
    const response = await mainSessionFetch(revokeEndpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const body: unknown = await response.json()
    // 404: already signed out, or a pasted key, which is not this device's to end.
    const ended =
      response.status === 404
        ? NoSuchDevice.safeParse(body).success
        : response.ok && DeviceRevoked.safeParse(body).success
    return ended ? 'ended' : 'unheard'
  } catch {
    return 'unheard'
  }
}

async function send(userDataPath: string, id: string, item: Item): Promise<void> {
  const { session, deviceKey } = item
  const [ofSession, ofKey] = await Promise.all([
    session ? sendSession(session) : 'ended',
    deviceKey ? sendDeviceKey(deviceKey) : 'ended'
  ])
  if (ofSession !== 'unheard') {
    delete item.session
  }
  if (ofKey !== 'unheard' && item.deviceKey === deviceKey) {
    delete item.deviceKey
  }
  item.unknown ||= ofSession === 'unknown'
  item.unsure = item.unknown || (holdsCredentials(item) && !item.sealed)
  if (!item.sealed || item.session !== session || item.deviceKey !== deviceKey) {
    await save(userDataPath, id, item)
  }
  // Unsealed, the rest is gone once the app quits.
  item.unsure = item.unknown || (holdsCredentials(item) && !item.sealed)
  if (!holdsCredentials(item) && !item.unsure) {
    stateOf(userDataPath).items.delete(id)
  }
  show(userDataPath, stateOf(userDataPath))
}

async function sendAll(userDataPath: string, state: State): Promise<void> {
  await load(userDataPath, state)
  const tried = new Set<string>()
  for (;;) {
    const next = [...state.items].find(([id, item]) => holdsCredentials(item) && !tried.has(id))
    if (!next) {
      return
    }
    tried.add(next[0])
    await send(userDataPath, ...next)
  }
}

/** Sends what is owed, and keeps trying in the background, ever less often, until it was heard. */
export async function settleOwedSignOuts(userDataPath: string): Promise<void> {
  const state = stateOf(userDataPath)
  if (state.retry) {
    clearTimeout(state.retry)
    state.retry = null
  }
  state.running ??= sendAll(userDataPath, state).finally(() => {
    state.running = null
    const waiting = [...state.items.values()].some(
      (item) => holdsCredentials(item) || item.locked !== undefined
    )
    if (waiting && !state.retry) {
      state.retry = setTimeout(() => void settleOwedSignOuts(userDataPath), state.retryMs)
      state.retry.unref?.()
      state.retryMs = Math.min(state.retryMs * 2, MAX_RETRY_MS)
    }
  })
  return state.running
}
