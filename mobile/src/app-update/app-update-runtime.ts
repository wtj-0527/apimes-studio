import Constants from 'expo-constants'
import { installedVersion } from '../installed-version'
import * as Linking from 'expo-linking'
import { useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import { ApimesPlayStorePresence } from '../../modules/apimes-play-store-presence/src'
import {
  loadAppUpdatePreferences,
  saveAppUpdateCheck,
  saveDismissedAppUpdateVersion
} from '../storage/app-update-preferences'
import { appStoreUpdateSource } from './app-store-update-source'
import { createAppUpdateChecker, type AppUpdateState } from './app-update-checker'
import type { AppUpdateSource } from './app-update-source'
import { createApimesDownloadUpdateSource } from './apimes-download-update-source'
import { createVersionPolicyGate } from './apimes-version-policy'

// expoConfig is embedded binary manifest because app does not use expo-updates; SDK 55 removed nativeAppVersion. Revisit version source if adopting OTA updates.
export const installedAppVersion: string | null = installedVersion()

/** Orca's retired GitHub APK package; APIMes Studio never ships it, so this is always false here. */
export const isRetiredGithubAndroidApp =
  Platform.OS === 'android' && Constants.expoConfig?.android?.package === 'com.stably.orca.mobile'

/** Play delivers this install's updates and forbids other update channels. */
export const isGooglePlayInstall =
  Platform.OS === 'android' && (ApimesPlayStorePresence?.isInstalledByPlayStore() ?? false)

/** The channel that installed this binary. */
function resolveAppUpdateSource(): AppUpdateSource | null {
  if (Platform.OS === 'android') {
    if (isGooglePlayInstall) {
      return null
    }
    // APIMes fork layer: APIMes Studio's APKs come from its download site, not GitHub Releases.
    return createApimesDownloadUpdateSource((input, init) => fetch(input, init))
  }
  if (Platform.OS === 'ios') {
    return appStoreUpdateSource
  }
  return null
}

const appUpdateSource = resolveAppUpdateSource()

/** False where no channel can be asked, so there is nothing to check by hand. */
export const canCheckForAppUpdates = appUpdateSource !== null

export const appUpdateChecker = createAppUpdateChecker({
  source: appUpdateSource,
  installedVersion: installedAppVersion,
  now: () => Date.now(),
  setTimer: (run, delayMs) => setTimeout(run, delayMs),
  clearTimer: (handle) => clearTimeout(handle),
  subscribeForeground: (onForeground) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        onForeground()
      }
    })
    return () => subscription.remove()
  },
  loadPreferences: loadAppUpdatePreferences,
  saveCheck: saveAppUpdateCheck,
  saveDismissedVersion: saveDismissedAppUpdateVersion
})

export function useAppUpdateState(): AppUpdateState {
  return useSyncExternalStore(appUpdateChecker.subscribe, appUpdateChecker.getSnapshot)
}

/** Opens the update the check found: the APK on the download site (Android) or App Store (iOS). */
export function openAppUpdate(url: string): void {
  void Linking.openURL(url).catch(() => {})
}

/** APIMes fork layer: blocks the app while APIMes requires a newer version (apimes-version-policy.ts). */
export const apimesVersionPolicy = createVersionPolicyGate({
  platform: Platform.OS === 'ios' ? 'ios' : 'android',
  installedVersion: installedAppVersion,
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  subscribeForeground: (onForeground) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        onForeground()
      }
    })
    return () => subscription.remove()
  }
})
