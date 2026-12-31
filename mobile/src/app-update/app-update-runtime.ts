import Constants from 'expo-constants'
import { installedVersion } from '../installed-version'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { resolveUpdateChannel } from './update-channel'
export { openLinkWithAlert as openAppUpdate } from '../platform/external-links/open-link-with-alert'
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

/** With the native build id, which app.json holds as iOS buildNumber or Android versionCode. */
export const installedAppVersionLabel = ((): string => {
  const { expoConfig } = Constants
  const build =
    Platform.OS === 'ios' ? expoConfig?.ios?.buildNumber : expoConfig?.android?.versionCode
  const version = `v${installedAppVersion ?? '?.?.?'}`
  return build ? `${version} (${String(build)})` : version
})()

/** Orca's retired GitHub APK package; APIMes Studio never ships it, so this is always false here. */
export const isRetiredGithubAndroidApp =
  Platform.OS === 'android' && Constants.expoConfig?.android?.package === 'com.stably.orca.mobile'

export const updateChannel = resolveUpdateChannel(
  Platform.OS,
  Platform.OS === 'android' && (ApimesPlayStorePresence?.isInstalledByPlayStore() ?? false),
  () =>
    requireOptionalNativeModule<{ isTestFlight(): boolean }>(
      'ApimesInstallSource'
    )?.isTestFlight() ?? false
)

function resolveAppUpdateSource(): AppUpdateSource | null {
  if (updateChannel === 'apk') {
    // APIMes fork layer: APIMes Studio's APKs come from its download site, not GitHub Releases.
    return createApimesDownloadUpdateSource((input, init) => fetch(input, init))
  }
  if (updateChannel === 'app-store') {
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
