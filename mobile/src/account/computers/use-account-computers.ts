import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { subscribeConnectionRevival } from '../../diagnostics/connection/connection-revival-signal'
import type { HostCatalogEntry, HostProfile } from '../../host-catalog/host-profile'
import { useAppScreenFocus } from '../../navigation/use-app-screen-focus'
import { phoneAccount } from '../phone-account'
import { loadHosts, peekHosts } from '../../host-catalog/host-store'
import { canRemove, shownHosts } from './account-computers'
import { phoneComputers, type PhoneComputersState } from './phone-computers'

// While there is none, the screen says it waits for one.
const REFRESH_NONE_MS = 10_000
const REFRESH_MS = 60_000

export function usePhoneComputersState(): PhoneComputersState {
  return useSyncExternalStore(phoneComputers.subscribe, phoneComputers.getState)
}

export function useSignInKey(): string | null | undefined {
  return useSyncExternalStore(phoneAccount.subscribe, phoneAccount.signInKey)
}

const NONE: readonly ListedComputer[] = []

/** The account's computers, whether this phone has them or not. */
export function useListedComputers(): readonly ListedComputer[] {
  return usePhoneComputersState().list?.computers ?? NONE
}

export function useCanRemove(host: Pick<HostCatalogEntry, 'keptByAccount'> | null): boolean {
  return host !== null && canRemove(host)
}

/** The computer that "Remove computer?" asks about; none for good once it can't be removed. */
export function useRemoveQuestion() {
  const [host, setHost] = useState<HostCatalogEntry | HostProfile | null>(null)
  if (host && !canRemove(host)) {
    setHost(null)
  }
  return [host, setHost] as const
}

/** Those of `hosts` that a person sees; `hosts` itself while sign-in is off. */
export function useShown<T extends HostCatalogEntry | HostProfile>(hosts: T[] | null): T[] | null {
  const state = usePhoneComputersState()
  const signInKey = useSignInKey()
  return useMemo(() => hosts && shownHosts(hosts, state, signInKey), [hosts, state, signInKey])
}

/** The same at one moment, for a list that is read once. */
export function shownNow<T extends HostCatalogEntry | HostProfile>(hosts: T[]): T[] {
  return shownHosts(hosts, phoneComputers.getState(), phoneAccount.signInKey())
}

/** Those of the computers `read` finds that a person sees; null until they are read. */
export function useShownRead<T extends HostCatalogEntry | HostProfile>(
  read: () => Promise<T[]>,
  { first, onFailed }: { first?: () => T[] | null; onFailed?: () => void } = {}
): T[] | null {
  const signInKey = useSignInKey()
  const [hosts, setHosts] = useState<T[] | null>(first ?? null)
  // Again once it is known who is signed in: until then their computers are left out.
  useEffect(() => {
    let live = true
    void read().then(
      (found) => live && setHosts(found),
      () => live && onFailed?.()
    )
    return () => {
      live = false
    }
  }, [read, onFailed, signInKey])
  return useShown(hosts)
}

/** The computers a settings page lists; null until they are read. */
export function useShownHosts(): HostProfile[] | null {
  return useShownRead(loadHosts, { first: peekHosts })
}

/** Reads the stored computers when the page comes to the front, and again as in `useShownHosts`. */
export function useReadOnFocus(read: (signInKey: string | null | undefined) => () => void): void {
  const signInKey = useSignInKey()
  useAppScreenFocus(useCallback(() => read(signInKey), [read, signInKey]))
}

/** Keeps the account's list fresh while `shown`; asks nothing while signed out. */
export function useAccountComputersRefresh(shown: boolean, none: boolean): void {
  const signInKey = useSignInKey()
  useEffect(() => {
    if (!shown || !signInKey || phoneComputers.getState().problem === 'off') {
      return undefined
    }
    const refresh = () => void phoneComputers.refresh()
    refresh()
    const timer = setInterval(refresh, none ? REFRESH_NONE_MS : REFRESH_MS)
    // Timers stand still while the app is in the background.
    const stopRevival = subscribeConnectionRevival(refresh)
    return () => {
      clearInterval(timer)
      stopRevival()
    }
  }, [shown, signInKey, none])
}
