import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import { appItem, appKey, legacyStorageName } from '../storage/app-storage-names'

// Why: WHEN_UNLOCKED_THIS_DEVICE_ONLY keeps pairing credentials off iCloud Keychain and backup restores.
const BASE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
}

const GENERATION_STORAGE_KEY = appKey('pairing-keychain-generation')
const PRESENCE_STORAGE_PREFIX = appKey('pairing-keychain-presence:')
const SERVICE_PREFIX = appItem('pairing.v')
// Why: every generation adds one read probe per miss; bound pathological recovery cost.
const MAX_GENERATION = 8

// A new keychain service selects a fresh Android alias to recover alias-local encryption faults (#6600).
function serviceForGeneration(generation: number, prefix = SERVICE_PREFIX): string | undefined {
  // Why: generation 0 must keep expo's default service so existing credentials stay readable.
  return generation <= 0 ? undefined : `${prefix}${generation}`
}

function optionsForGeneration(
  generation: number,
  prefix = SERVICE_PREFIX
): SecureStore.SecureStoreOptions {
  const keychainService = serviceForGeneration(generation, prefix)
  return keychainService ? { ...BASE_OPTIONS, keychainService } : BASE_OPTIONS
}

// Builds before the rename named rotated services under Orca's prefix; reads and deletes try both.
const LEGACY_SERVICE_PREFIX = legacyStorageName(SERVICE_PREFIX)

function servicePrefixes(generation: number): readonly string[] {
  return generation > 0 && LEGACY_SERVICE_PREFIX !== null
    ? [SERVICE_PREFIX, LEGACY_SERVICE_PREFIX]
    : [SERVICE_PREFIX]
}

async function getItemAtGeneration(key: string, generation: number): Promise<string | null> {
  for (const prefix of servicePrefixes(generation)) {
    const value = await SecureStore.getItemAsync(key, optionsForGeneration(generation, prefix))
    if (value !== null) {
      return value
    }
  }
  return null
}

type LoadedGeneration =
  | { generation: number; pending: boolean; reliable: true }
  | { generation: 0; pending: false; reliable: false; error: unknown }

type GenerationState = { generation: number; pending: boolean }
type PresenceChange = { storageKey: string; previousRaw: string | null }

let cachedGeneration: GenerationState | null = null
let keychainMutation: Promise<void> = Promise.resolve()

function parseGeneration(raw: string | null): LoadedGeneration {
  if (raw === null) {
    return { generation: 0, pending: false, reliable: true }
  }
  const pending = raw.endsWith(':pending')
  const generationRaw = pending ? raw.slice(0, -':pending'.length) : raw
  const parsed = Number(generationRaw)
  if (
    !Number.isInteger(parsed) ||
    parsed < 0 ||
    parsed > MAX_GENERATION ||
    (pending && parsed === 0) ||
    String(parsed) !== generationRaw
  ) {
    return {
      generation: 0,
      pending: false,
      reliable: false,
      error: new Error('pairing keychain generation record is invalid')
    }
  }
  return { generation: parsed, pending, reliable: true }
}

function parsePresenceGeneration(raw: string | null): number | null {
  if (raw === null) {
    return null
  }
  const parsed = Number(raw)
  if (
    !Number.isInteger(parsed) ||
    parsed < 0 ||
    parsed > MAX_GENERATION ||
    String(parsed) !== raw
  ) {
    throw new Error('pairing keychain presence record is invalid')
  }
  return parsed
}

function presenceStorageKey(key: string): string {
  return `${PRESENCE_STORAGE_PREFIX}${key}`
}

async function loadPresenceGeneration(key: string): Promise<number | null> {
  if (Platform.OS !== 'android') {
    return null
  }
  return parsePresenceGeneration(await AsyncStorage.getItem(presenceStorageKey(key)))
}

async function loadGeneration(): Promise<LoadedGeneration> {
  if (cachedGeneration !== null) {
    return { ...cachedGeneration, reliable: true }
  }
  try {
    const loaded = parseGeneration(await AsyncStorage.getItem(GENERATION_STORAGE_KEY))
    if (loaded.reliable) {
      cachedGeneration = { generation: loaded.generation, pending: loaded.pending }
    }
    return loaded
  } catch (error) {
    // Why: don't cache or rotate from a guess; a later read may recover the durable pointer.
    return { generation: 0, pending: false, reliable: false, error }
  }
}

// Why: reads only walk back from the recorded generation, so persist before writing under it.
async function commitGeneration(generation: number, pending: boolean): Promise<void> {
  const raw = pending ? `${generation}:pending` : String(generation)
  await AsyncStorage.setItem(GENERATION_STORAGE_KEY, raw)
  cachedGeneration = { generation, pending }
}

function enqueueKeychainMutation(operation: () => Promise<void>): Promise<void> {
  const mutation = keychainMutation.then(operation)
  keychainMutation = mutation.catch(() => {})
  return mutation
}

async function preparePresenceWrite(
  key: string,
  generation: number
): Promise<PresenceChange | null> {
  if (Platform.OS !== 'android') {
    return null
  }
  // Why: Expo Android returns null for both absent and undecryptable entries.
  const storageKey = presenceStorageKey(key)
  const previousRaw = await AsyncStorage.getItem(storageKey)
  parsePresenceGeneration(previousRaw)
  await AsyncStorage.setItem(storageKey, String(generation))
  return { storageKey, previousRaw }
}

async function restorePresence(change: PresenceChange | null): Promise<void> {
  if (!change) {
    return
  }
  if (change.previousRaw === null) {
    await AsyncStorage.removeItem(change.storageKey)
    return
  }
  await AsyncStorage.setItem(change.storageKey, change.previousRaw)
}

async function setItemAtGeneration(key: string, value: string, generation: number): Promise<void> {
  const presenceChange = await preparePresenceWrite(key, generation)
  try {
    await SecureStore.setItemAsync(key, value, optionsForGeneration(generation))
  } catch (error) {
    // Why: a failed rollback leaves reads fail-closed at the attempted generation.
    await restorePresence(presenceChange).catch(() => {})
    throw error
  }
}

// signal: a caller that stopped waiting skips the native read once queued mutations clear.
// An item builds before the rename stored under Orca's name moves to this app's on first read.
export async function readPairingKeychainItem(
  key: string,
  signal?: AbortSignal
): Promise<string | null> {
  const value = await readPairingKeychainItemAt(key, signal)
  const legacyKey = legacyStorageName(key)
  if (value !== null || legacyKey === null || signal?.aborted) {
    return value
  }
  const legacyValue = await readPairingKeychainItemAt(legacyKey, signal)
  if (legacyValue !== null) {
    await writePairingKeychainItem(key, legacyValue)
      .then(() => deletePairingKeychainItem(legacyKey))
      .catch(() => {})
  }
  return legacyValue
}

async function readPairingKeychainItemAt(
  key: string,
  signal?: AbortSignal
): Promise<string | null> {
  await keychainMutation
  if (signal?.aborted) {
    return null
  }
  const presenceGeneration = await loadPresenceGeneration(key)
  if (signal?.aborted) {
    return null
  }
  if (presenceGeneration !== null) {
    const value = await getItemAtGeneration(key, presenceGeneration)
    if (value === null) {
      // Treat Android’s absent/undecryptable null as absent so orphan cleanup remains reachable.
      // Keep presence to prevent resurrecting an older secret; delete or re-pair clears it.
      return null
    }
    return value
  }
  const loaded = await loadGeneration()
  const firstCandidate = loaded.reliable ? loaded.generation : MAX_GENERATION
  for (let candidate = firstCandidate; candidate >= 0 && !signal?.aborted; candidate -= 1) {
    const value = await getItemAtGeneration(key, candidate)
    if (value !== null) {
      return value
    }
  }
  return null
}

async function writePairingKeychainItemImpl(key: string, value: string): Promise<void> {
  const loaded = await loadGeneration()
  if (!loaded.reliable) {
    throw loaded.error
  }
  const generation = loaded.generation
  let firstError: unknown
  try {
    await setItemAtGeneration(key, value, generation)
    if (loaded.pending) {
      await commitGeneration(generation, false)
    }
    return
  } catch (error) {
    firstError = error
  }

  // Why: retry an unconfirmed alias instead of exhausting generations on a device-wide failure.
  if (loaded.pending || !isAndroidEncryptionFailure(firstError)) {
    throw firstError
  }
  const rotated = generation + 1
  if (rotated > MAX_GENERATION) {
    throw firstError
  }
  try {
    await commitGeneration(rotated, true)
  } catch {
    throw firstError
  }
  try {
    await setItemAtGeneration(key, value, rotated)
    await commitGeneration(rotated, false)
  } catch {
    throw firstError
  }
}

function isAndroidEncryptionFailure(error: unknown): boolean {
  if (Platform.OS !== 'android' || !error || typeof error !== 'object') {
    return false
  }
  const message = 'message' in error ? error.message : null
  return typeof message === 'string' && message.includes('Could not encrypt the value for key')
}

export function writePairingKeychainItem(key: string, value: string): Promise<void> {
  return enqueueKeychainMutation(() => writePairingKeychainItemImpl(key, value))
}

async function deletePairingKeychainItemImpl(key: string): Promise<void> {
  const loaded = await loadGeneration()
  const firstCandidate = loaded.reliable ? loaded.generation : MAX_GENERATION
  let firstError: unknown
  for (let candidate = firstCandidate; candidate >= 0; candidate -= 1) {
    for (const prefix of servicePrefixes(candidate)) {
      try {
        await SecureStore.deleteItemAsync(key, optionsForGeneration(candidate, prefix))
      } catch (error) {
        firstError ??= error
      }
    }
  }
  if (firstError !== undefined) {
    throw firstError
  }
  if (Platform.OS === 'android') {
    await AsyncStorage.removeItem(presenceStorageKey(key))
  }
}

export function deletePairingKeychainItem(key: string): Promise<void> {
  const legacyKey = legacyStorageName(key)
  return enqueueKeychainMutation(async () => {
    await deletePairingKeychainItemImpl(key)
    if (legacyKey !== null) {
      await deletePairingKeychainItemImpl(legacyKey)
    }
  })
}
