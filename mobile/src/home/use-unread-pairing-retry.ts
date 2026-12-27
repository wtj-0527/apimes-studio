import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { AppState } from 'react-native'
import { replaceEqualDeep } from '@tanstack/react-query'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { loadHostCatalog } from '../host-catalog/host-store'
import { hasUnreadPairing, startUnreadPairingRetry } from '../host-catalog/unread-pairing-retry'

/** Reads a pairing the phone refused again by itself, so nobody has to tap its row. */
export function useUnreadPairingRetry(
  catalog: readonly HostCatalogEntry[],
  setCatalog: Dispatch<SetStateAction<HostCatalogEntry[] | null>>
): void {
  const unread = hasUnreadPairing(catalog)
  useEffect(() => {
    if (!unread) {
      return undefined
    }
    let stale = false
    const stop = startUnreadPairingRetry(AppState, () => {
      void loadHostCatalog().then(
        (next) => {
          if (!stale) {
            setCatalog((previous) => replaceEqualDeep(previous, next))
          }
        },
        () => {}
      )
    })
    return () => {
      stale = true
      stop()
    }
  }, [setCatalog, unread])
}
