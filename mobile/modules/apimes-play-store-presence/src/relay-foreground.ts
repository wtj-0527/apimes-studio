import { requireOptionalNativeModule } from 'expo-modules-core'
type RelayForegroundModule = { start(): void; stop(): void }
export const ApimesRelayForeground =
  requireOptionalNativeModule<RelayForegroundModule>('ApimesRelayForeground')
export function startRelayForegroundService() {
  ApimesRelayForeground?.start()
}
export function stopRelayForegroundService() {
  ApimesRelayForeground?.stop()
}
