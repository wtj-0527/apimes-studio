import { savedFileLabels } from '../file-sharing/download-folder-labels'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { AppState, DeviceEventEmitter, Platform } from 'react-native'
import { translate } from '../../i18n/mobile-i18n'
import type { SavedAndroidAttachment } from '../file-sharing/save-android-attachment'
import type { DownloadRecord } from './download-file'

type JobModule = {
  enabled: () => boolean
  configure: (enabled: boolean) => void
  schedule: (
    id: string,
    name: string,
    cancel: string,
    paused: string,
    waiting: string,
    source: string | null
  ) => boolean
  /** The source of the download whose notification opened the app, until taken. */
  opened: (take: boolean) => string | null
  attach: (id: string) => string | null
  /** A percent below 0 is a download of unknown size. */
  progress: (id: string, percent: number, text: string) => boolean
  finish: (
    id: string,
    message: string | null,
    uri: string | null,
    folder: string | null,
    labels: Record<string, string> | null
  ) => void
}
export const androidJobs =
  Platform.OS === 'android' ? requireOptionalNativeModule<JobModule>('ApimesDownload') : null
const scheduled = new Set<string>()
const leases = new Map<string, { token: string; release: () => void }>()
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
        translate('downloads.return', 'Resume in the app'),
        translate('downloads.waiting', 'Waiting for connection'),
        'source' in task.request && task.request.source
          ? JSON.stringify({ ...task.request.source, hostId: task.hostId })
          : null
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
  resolve?.release()
  const message =
    state === 'done'
      ? translate('downloads.done', 'Download complete')
      : state === 'failed'
        ? translate('downloads.failed', 'Download failed. Check free space and try again.')
        : state === 'paused'
          ? translate('downloads.return', 'Resume in the app')
          : null
  try {
    androidJobs?.finish(
      id,
      message,
      file?.uri ?? null,
      file?.folderUri ?? null,
      file ? savedFileLabels(file) : null
    )
  } catch {
    /* Job already stopped. */
  }
}
export function attachJob(
  id: string,
  onChange: (reason: 'start' | 'network' | 'paused' | 'user' | 'cancel') => void
) {
  const token = androidJobs?.attach(id)
  const old = leases.get(id)
  if (!token || old?.token === token) {
    return Promise.resolve()
  }
  if (old) {
    old.release()
    leases.delete(id)
    onChange('network')
  }
  scheduled.add(id)
  return new Promise<void>((resolve) => {
    const sub = DeviceEventEmitter.addListener('ApimesDownloadStop', (e) => {
      if (e.downloadId !== id || e.lease !== token) {
        return
      }
      leases.get(id)?.release()
      leases.delete(id)
      if (e.reason !== 'network') {
        scheduled.delete(id)
      }
      onChange(e.reason)
    })
    leases.set(id, {
      token,
      release: () => {
        sub.remove()
        resolve()
      }
    })
    onChange('start')
  })
}
