import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { appKey } from '../../storage/app-storage-names'

// One computer every Home tab shows, or null for all of them; it outlives restarts.
const SCOPE_KEY = appKey('homeComputerScope')
// The per-tab choices this replaces; dropped once so they never come back.
const RETIRED_KEYS = [appKey('homeTabHost:usage'), appKey('homeTabHost:automations')]
const STORAGE_READ_TIMEOUT_MS = 3_000

type ScopeState = { readonly loaded: boolean; readonly hostId: string | null }

let state: ScopeState = { loaded: false, hostId: null }
let hydration: Promise<void> | null = null
// A pick made before the stored read lands wins over it.
let pickedBeforeLoad = false
const listeners = new Set<() => void>()

function setState(next: ScopeState): void {
  if (next.loaded === state.loaded && next.hostId === state.hostId) {
    return
  }
  state = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function hydrate(): Promise<void> {
  if (hydration) {
    return hydration
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('storage read timeout')), STORAGE_READ_TIMEOUT_MS)
  })
  hydration = Promise.race([AsyncStorage.getItem(SCOPE_KEY), timeout])
    .then((raw) => {
      if (!pickedBeforeLoad) {
        setState({ loaded: true, hostId: typeof raw === 'string' && raw !== '' ? raw : null })
      }
    })
    // An unreadable choice shows every computer rather than holding Home on a spinner.
    .catch(() => setState({ ...state, loaded: true }))
    .finally(() => {
      clearTimeout(timer)
      void AsyncStorage.multiRemove(RETIRED_KEYS).catch(() => undefined)
    })
  return hydration
}

function pick(hostId: string | null): void {
  pickedBeforeLoad = !state.loaded
  setState({ loaded: true, hostId })
  void (
    hostId === null ? AsyncStorage.removeItem(SCOPE_KEY) : AsyncStorage.setItem(SCOPE_KEY, hostId)
  ).catch(() => undefined)
}

export type HomeComputerScope = {
  /** The computer every tab shows, or null for all; a computer no longer paired reads as null. */
  hostId: string | null
  loaded: boolean
  pick: (hostId: string | null) => void
}

export function useHomeComputerScope(options: {
  pairedHostIds: readonly string[]
  /** Only an authoritative catalog can prove the chosen computer was unpaired. */
  catalogAuthoritative: boolean
}): HomeComputerScope {
  const current = useSyncExternalStore(subscribe, () => state)
  useEffect(() => {
    void hydrate()
  }, [])
  const paired = current.hostId !== null && options.pairedHostIds.includes(current.hostId)
  // Until the catalog is read, the saved computer stands, so Home never flashes every computer first.
  const known = current.hostId !== null && (paired || !options.catalogAuthoritative)
  const unpaired = current.hostId !== null && options.catalogAuthoritative && !paired
  useEffect(() => {
    if (unpaired) {
      pick(null)
    }
  }, [unpaired])
  const choose = useCallback((hostId: string | null) => pick(hostId), [])
  const hostId = known ? current.hostId : null
  return useMemo(
    () => ({ hostId, loaded: current.loaded, pick: choose }),
    [hostId, current.loaded, choose]
  )
}
