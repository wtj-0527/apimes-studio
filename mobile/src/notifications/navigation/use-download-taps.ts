import { useEffect, useEffectEvent } from 'react'
import { DeviceEventEmitter } from 'react-native'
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
      const source = androidJobs?.opened(true)
      if (!source) {
        return
      }
      const hosts = await loadHostCatalog().catch(() => null)
      const target = getNotificationNavigationTarget(
        JSON.parse(source),
        notificationNavigationOptions(hosts)
      )
      if (target && !disposed) {
        onTarget(target)
      }
    }
    void follow()
    const taps = DeviceEventEmitter.addListener('ApimesDownloadOpened', () => void follow())
    return () => {
      disposed = true
      taps.remove()
    }
  }, [])
}
