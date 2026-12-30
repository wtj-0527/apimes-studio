import { requireOptionalNativeModule } from 'expo-modules-core'

// iOS only: Android does not stop an app the moment it leaves the screen.
const BackgroundTime = requireOptionalNativeModule<{
  begin: (key: number) => Promise<void>
  end: (key: number) => Promise<void>
}>('ApimesBackgroundTime')

let lastKey = 0

/** Lets work go on for the seconds iOS allows after the app leaves the screen, until the returned call. */
export function holdBackgroundTime(): () => void {
  const key = ++lastKey
  void BackgroundTime?.begin(key).catch(() => {})
  return () => void BackgroundTime?.end(key).catch(() => {})
}
