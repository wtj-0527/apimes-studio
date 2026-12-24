import { requireOptionalNativeModule } from 'expo-modules-core'
import { AppState, DeviceEventEmitter, Platform } from 'react-native'
import { translate } from '../../i18n/mobile-i18n'
import type { SavedAndroidAttachment } from '../file-sharing/save-android-attachment'
import type { DownloadRecord } from './download-file'

type JobModule = {
  enabled: () => boolean
  configure: (enabled: boolean) => void
  schedule: (id: string, name: string, cancel: string, paused: string) => boolean
  attach: (id: string) => boolean
  progress: (id: string, percent: number) => boolean
  finish: (id: string, message: string | null, uri: string | null, mime: string | null) => void
}
export const androidJobs =
  Platform.OS === 'android' ? requireOptionalNativeModule<JobModule>('ApimesDownload') : null
const scheduled = new Set<string>()
const leases = new Map<string, () => void>()
export const hasLease = (id: string) => leases.has(id)
export function schedule(task: DownloadRecord) {
  if (!androidJobs || AppState.currentState !== 'active' || scheduled.has(task.id)) {
    return
  }
  try {
    if (
      androidJobs.enabled() &&
      androidJobs.schedule(
        task.id,
        task.name,
        translate('downloads.cancel', 'Cancel'),
        translate('downloads.return', 'Resume in the app')
      )
    ) {
      scheduled.add(task.id)
    }
  } catch {
    /* Foreground downloads work without a system job. */
  }
}
export function finish(
  id: string,
  state: 'done' | 'failed' | 'paused' | 'cancel',
  file?: SavedAndroidAttachment
) {
  const resolve = leases.get(id)
  leases.delete(id)
  scheduled.delete(id)
  resolve?.()
  const message =
    state === 'done'
      ? translate('downloads.done', 'Download complete')
      : state === 'failed'
        ? translate('downloads.failed', 'Download failed. Check free space and try again.')
        : state === 'paused'
          ? translate('downloads.return', 'Resume in the app')
          : null
  try {
    androidJobs?.finish(id, message, file?.uri ?? null, file?.mime ?? null)
  } catch {
    /* Job already stopped. */
  }
}
export function attachJob(
  id: string,
  onChange: (reason: 'start' | 'paused' | 'user' | 'cancel') => void
) {
  if (!androidJobs?.attach(id) || leases.has(id)) {
    return Promise.resolve()
  }
  scheduled.add(id)
  return new Promise<void>((resolve) => {
    const sub = DeviceEventEmitter.addListener('ApimesDownloadStop', (e) => {
      if (e.downloadId !== id) {
        return
      }
      leases.get(id)?.()
      leases.delete(id)
      scheduled.delete(id)
      onChange(e.reason)
    })
    leases.set(id, () => {
      sub.remove()
      resolve()
    })
    onChange('start')
  })
}
