import type { AppStateStatus } from 'react-native'
import type { HostCatalogEntry } from './host-profile'

// iOS refuses these reads for a moment around unlock; past these, the row's tap or the next return retries.
const RETRY_DELAYS_MS = [500, 2_000, 6_000]

type AppStateSource = {
  currentState: string | null | undefined
  addEventListener: (
    type: 'change',
    listener: (state: AppStateStatus) => void
  ) => { remove: () => void }
}

export const hasUnreadPairing = (catalog: readonly HostCatalogEntry[]): boolean =>
  catalog.some((host) => host.credentialStatus === 'temporarily-unavailable')

/** Reads pairings again while the app is on screen, and on each return to it, until stopped. */
export function startUnreadPairingRetry(appState: AppStateSource, reload: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (attempt: number): void => {
    clearTimeout(timer)
    const delay = RETRY_DELAYS_MS[attempt]
    if (delay === undefined) {
      return
    }
    timer = setTimeout(() => {
      reload()
      schedule(attempt + 1)
    }, delay)
  }
  if (appState.currentState === 'active') {
    schedule(0)
  }
  const subscription = appState.addEventListener('change', (state) => {
    if (state === 'active') {
      reload()
      schedule(0)
    } else {
      clearTimeout(timer)
    }
  })
  return () => {
    clearTimeout(timer)
    subscription.remove()
  }
}
