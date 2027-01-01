import { recordDownloadTap } from '../../diagnostics/download-tap'
import { useEffect, useEffectEvent } from 'react'
import { AppState, DeviceEventEmitter } from 'react-native'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { androidJobs } from '../../platform/downloads/android-jobs'
import {
  getNotificationNavigationTarget,
  notificationNavigationOptions,
  type NotificationNavigationTarget
} from './notification-routing'

/** Android: a tapped download notification opens the chat its file is in, whether the tap started the app or found it running. */
export function useDownloadTaps(open: (target: NotificationNavigationTarget) => void): void {
  const onTarget = useEffectEvent(open)
  useEffect(() => {
    let disposed = false
    async function follow(): Promise<void> {
      if (!androidJobs?.opened(false)) {
        return
      }
      recordDownloadTap('received')
      const hosts = await loadHostCatalog().catch(() => null)
      // Keep the tap for a replacement listener until this one can actually route it.
      if (disposed) {
        return
      }
      const source = androidJobs.opened(true)
      if (source === null) {
        return
      }
      let data: unknown
      try {
        data = JSON.parse(source)
      } catch {
        return recordDownloadTap('invalid-source')
      }
      if (!data) {
        return recordDownloadTap('no-source')
      }
      const target = getNotificationNavigationTarget(data, notificationNavigationOptions(hosts))
      if (!target) {
        return recordDownloadTap('unknown-host')
      }
      recordDownloadTap(
        target.credentialRecovery
          ? 'credentials'
          : target.sessionTarget?.params.botItem
            ? 'message'
            : target.sessionTarget
              ? 'chat'
              : 'host'
      )
      onTarget(target)
    }
    const taps = DeviceEventEmitter.addListener('ApimesDownloadOpened', () => void follow())
    const resume = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void follow()
      }
    })
    void follow()
    return () => {
      disposed = true
      taps.remove()
      resume.remove()
    }
  }, [])
}
