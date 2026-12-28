import Constants from 'expo-constants'
import { Platform } from 'react-native'

// Match Expo's native platform overrides, including local builds without Fastlane.
export function installedVersion(): string | null {
  const config = Constants.expoConfig
  const version = Platform.OS === 'ios' ? config?.ios?.version : config?.android?.version
  return version ?? config?.version ?? null
}

/** The version with its store build, such as `0.0.7 (5)`; null when either is missing. */
export function installedAppLabel(): string | null {
  const config = Constants.expoConfig
  const build = Platform.OS === 'ios' ? config?.ios?.buildNumber : config?.android?.versionCode
  const version = installedVersion()
  return version && build ? `${version} (${build})` : null
}
