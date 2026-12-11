// Mes fork layer (docs/mes/FORK.md): builds before the rename kept the phone's settings, paired
// hosts and caches under Orca's `orca:` / `orca.` keys. The first storage call of each launch
// waits while those move to `apimes:` / `apimes.` (app-storage-names.ts), so no reader ever sees
// a half-moved store, whatever module asks first. Keys pages served by a desktop read by name
// (page-storage-keys.ts) keep their names: older desktops serve pages that only know those.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { isPageStorageKey } from '../mobile-web-shell/page-storage/page-storage-keys'

type Pair = readonly [string, string | null]

/** The name a key moves to, or null for a key that stays. */
export function migratedStorageKey(key: string): string | null {
  if (isPageStorageKey(key)) {
    return null
  }
  if (key.startsWith('orca:')) {
    return `apimes:${key.slice('orca:'.length)}`
  }
  return key.startsWith('orca.') ? `apimes.${key.slice('orca.'.length)}` : null
}

/** What to write and remove: a key the new name already holds keeps the newer value. */
export function legacyStorageMoves(
  keys: readonly string[],
  values: readonly Pair[]
): { set: [string, string][]; remove: string[] } {
  const present = new Set(keys)
  const set: [string, string][] = []
  const remove: string[] = []
  for (const [key, value] of values) {
    const target = migratedStorageKey(key)
    if (target === null) {
      continue
    }
    remove.push(key)
    if (value !== null && !present.has(target)) {
      set.push([target, value])
    }
  }
  return { set, remove }
}

type StorageMethods = Pick<
  typeof AsyncStorage,
  | 'getItem'
  | 'setItem'
  | 'removeItem'
  | 'mergeItem'
  | 'clear'
  | 'getAllKeys'
  | 'multiGet'
  | 'multiSet'
  | 'multiRemove'
  | 'multiMerge'
>

/** Moves legacy keys, then every storage call runs; a failed move leaves them for the next launch. */
export function installLegacyStorageMigration(storage: StorageMethods = AsyncStorage): void {
  const original = {
    getItem: storage.getItem.bind(storage),
    setItem: storage.setItem.bind(storage),
    removeItem: storage.removeItem.bind(storage),
    mergeItem: storage.mergeItem.bind(storage),
    clear: storage.clear.bind(storage),
    getAllKeys: storage.getAllKeys.bind(storage),
    multiGet: storage.multiGet.bind(storage),
    multiSet: storage.multiSet.bind(storage),
    multiRemove: storage.multiRemove.bind(storage),
    multiMerge: storage.multiMerge.bind(storage)
  }
  const migration = (async () => {
    const keys = await original.getAllKeys()
    const legacy = keys.filter((key) => migratedStorageKey(key) !== null)
    if (legacy.length === 0) {
      return
    }
    const moves = legacyStorageMoves(keys, await original.multiGet(legacy))
    if (moves.set.length > 0) {
      await original.multiSet(moves.set)
    }
    await original.multiRemove(moves.remove)
  })().catch(() => {})
  const after =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await migration
      return call(...args)
    }
  storage.getItem = after(original.getItem)
  storage.setItem = after(original.setItem)
  storage.removeItem = after(original.removeItem)
  storage.mergeItem = after(original.mergeItem)
  storage.clear = after(original.clear)
  storage.getAllKeys = after(original.getAllKeys)
  storage.multiGet = after(original.multiGet)
  storage.multiSet = after(original.multiSet)
  storage.multiRemove = after(original.multiRemove)
  storage.multiMerge = after(original.multiMerge)
}
