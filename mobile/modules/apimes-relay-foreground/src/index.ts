import { requireOptionalNativeModule } from 'expo-modules-core'

type ApimesRelayForegroundModule = {
  /** onStopped: Android ended the service, not `stop`. */
  addListener(event: 'onTick' | 'onStopped', listener: () => void): { remove(): void }
  /** False when Android refuses the start (e.g. a background start on Android 12+). */
  start(channelName: string, text: string): boolean
  stop(): void
  scheduleTick(delayMs: number): void
  runTimers(durationMs: number): void
}

/** Null off Android and in a binary built before the module existed. */
export const relayForegroundService =
  requireOptionalNativeModule<ApimesRelayForegroundModule>('ApimesRelayForeground')
