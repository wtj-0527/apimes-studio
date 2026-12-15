import { requireOptionalNativeModule } from 'expo-modules-core'

type ApimesRelayForegroundModule = {
  /** False when Android refuses the start (e.g. a background start on Android 12+). */
  start(): boolean
  stop(): void
}

/** Null off Android and in a binary built before the module existed. */
const ApimesRelayForeground =
  requireOptionalNativeModule<ApimesRelayForegroundModule>('ApimesRelayForeground')

let running = false

// Idempotent: callers sync on every state change, and a repeat background start would be refused.
export function startRelayForegroundService(): void {
  if (!running && ApimesRelayForeground) {
    running = ApimesRelayForeground.start()
  }
}

// Unconditional: a JS reload resets `running` while the native service may still be up.
export function stopRelayForegroundService(): void {
  running = false
  ApimesRelayForeground?.stop()
}
