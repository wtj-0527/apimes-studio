import { requireOptionalNativeModule } from 'expo-modules-core'

export type RelayForegroundService = {
  /** onStopped: Android ended that round's service, not `stop`. Either may arrive during a later round. */
  addListener(
    event: 'onTick' | 'onStopped',
    listener: (event: { round: number }) => void
  ): { remove(): void }
  /** False when Android refuses the start (e.g. a background start on Android 12+). */
  start(round: number, channelName: string, text: string): boolean
  /** Ends the service and its tick; time held with `setAwake` is its holder's to give back. */
  stop(): void
  /** Replaces the one tick there is; the event names its round. */
  scheduleTick(round: number, delayMs: number): void
  /** JS timers run, and the processor stays awake, for this long from now; 0 ends it. */
  setAwake(durationMs: number): void
}

/** Null off Android and in a binary built before the module existed. */
export const relayForegroundService =
  requireOptionalNativeModule<RelayForegroundService>('ApimesRelayForeground')
