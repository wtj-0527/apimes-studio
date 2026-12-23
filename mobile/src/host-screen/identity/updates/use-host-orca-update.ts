import { read } from './host-update-state'
import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostOrcaUpdateState,
  subscribeHostOrcaUpdate,
  subscribeHostOrcaUpdates,
  type HostOrcaUpdate
} from './host-orca-update'

export function useHostUpdateNotice(key: string) {
  const notice = () => {
    const { snapshot, entry, updateNotice } = read(key)
    if (snapshot?.card || updateNotice) {
      return updateNotice
    }
    return entry?.phase === 'restarting' ? (entry.targetVersion ?? undefined) : undefined
  }
  return useSyncExternalStore(useKeySubscription(key), notice, notice)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostOrcaUpdateKeys(
  keys: readonly string[],
  due: (update: HostOrcaUpdate) => boolean
): string {
  const dueKeys = (): string => keys.filter((key) => due(readHostOrcaUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostOrcaUpdates, dueKeys, dueKeys)
}

export function useHostOrcaUpdate(key: string): HostOrcaUpdate {
  return useHostUpdateDetails(key)
}

export function useHostUpdateDetails(key: string) {
  const snapshot = (): HostOrcaUpdate => readHostOrcaUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostOrcaUpdate(key, listener), [key])
}
