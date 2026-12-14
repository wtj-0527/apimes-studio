import Constants from 'expo-constants'
import { Platform } from 'react-native'

// Match Expo's native platform overrides, including local builds without Fastlane.
export function installedVersion(): string | null {
  const config = Constants.expoConfig
  const version = Platform.OS === 'ios' ? config?.ios?.version : config?.android?.version
  return version ?? config?.version ?? null
}
