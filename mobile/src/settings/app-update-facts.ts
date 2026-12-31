import {
  appUpdateChecker,
  canCheckForAppUpdates,
  openAppUpdate,
  updateChannel,
  useAppUpdateState
} from '../app-update/app-update-runtime'
import type { AppUpdateCheckOutcome } from '../app-update/app-update-checker'

/** The store that updates this app by itself, if one does. */
export const appStoreChannel: 'google-play' | 'testflight' | undefined =
  updateChannel === 'google-play' || updateChannel === 'testflight' ? updateChannel : undefined

export type AppUpdateFacts = {
  readonly canCheck: boolean
  readonly checking: boolean
  readonly lastCheckedAt: number | null
  /** The newer version, if one is out. */
  readonly available: string | null
}

export function useAppUpdateFacts(): AppUpdateFacts {
  const { available, checking, lastCheckedAt } = useAppUpdateState()
  return {
    canCheck: canCheckForAppUpdates,
    checking,
    lastCheckedAt,
    available: available?.version ?? null
  }
}

export const checkForAppUpdate = (): Promise<AppUpdateCheckOutcome> => appUpdateChecker.checkNow()

export function openKnownAppUpdate(): void {
  const { available } = appUpdateChecker.getSnapshot()
  if (available) {
    openAppUpdate(available.url)
  }
}
