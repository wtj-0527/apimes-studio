import AsyncStorage from '@react-native-async-storage/async-storage'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import * as z from 'zod'
import { appKey } from '../../storage/app-storage-names'
import { traceSavedFile } from '../../diagnostics/transfer-failures'
import { savedFileStatus } from '../../../modules/apimes-mobile-web-shell/src/index'
import { safeStageBasename } from '../host-file-handoff/safe-stage-basename'
import type { FileProgress } from '../file-sharing/file-sharer-contract'
import type { SavedAndroidAttachment } from '../file-sharing/save-android-attachment'
import type { DownloadRecord } from './download-file'

export type Result = SavedAndroidAttachment | undefined
export type Task = DownloadRecord & {
  progress?: { bytes: number; total: number }
  waiting?: boolean
  changed?: boolean
  paused?: boolean
  fallback?: boolean
  resolve?: (result: Result) => void
  reject?: (error: unknown) => void
  promise?: Promise<Result>
}

const location = z.object({
  uri: z.string().regex(/^(content|file):\/\//),
  folderUri: z.string().startsWith('content://').optional(),
  mime: z.string(),
  // Absent from records written by earlier versions.
  size: z.number().int().nonnegative().optional()
})
function prefix(hostId: string) {
  return appKey(`saved-download:${bytesToHex(sha256(hostId))}:`)
}
function storageKey(hostId: string, key: string) {
  return prefix(hostId) + bytesToHex(sha256(key))
}
let writes = Promise.resolve()
function write(operation: () => Promise<void>) {
  const next = writes.then(operation)
  writes = next.catch(() => traceSavedFile('record_write'))
  return next
}
export function rememberDownload(
  task: Pick<Task, 'key' | 'hostId'>,
  file: SavedAndroidAttachment & { size?: number }
) {
  return write(() =>
    AsyncStorage.setItem(storageKey(task.hostId, task.key), JSON.stringify(location.parse(file)))
  )
}
/** The same files under another host; the old records stay until that host is removed. */
export function copyDownloads(fromHostId: string, toHostId: string) {
  return write(async () => {
    const start = prefix(fromHostId)
    for (const key of await AsyncStorage.getAllKeys()) {
      const to = prefix(toHostId) + key.slice(start.length)
      const record = key.startsWith(start) ? await AsyncStorage.getItem(key) : null
      if (record !== null && (await AsyncStorage.getItem(to)) === null) {
        await AsyncStorage.setItem(to, record)
      }
    }
  })
}
export function forgetDownloads(hostId: string) {
  return write(async () => {
    const start = prefix(hostId)
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(start))
    if (keys.length) {
      await AsyncStorage.multiRemove(keys)
    }
  })
}
export async function savedDownload(hostId: string, key: string, path: string) {
  const id = storageKey(hostId, key)
  await writes
  let raw: string | null
  let file: SavedAndroidAttachment & { size?: number }
  try {
    raw = await AsyncStorage.getItem(id)
    if (!raw) {
      return { status: 'unrecorded', file: undefined } as const
    }
    file = { ...location.parse(JSON.parse(raw)), name: safeStageBasename(path) }
  } catch {
    traceSavedFile('record_read')
    return { status: 'unavailable', file: undefined } as const
  }
  const status = await savedFileStatus(file.uri, file.size).catch(() => 'unavailable' as const)
  if (status !== 'readable') {
    traceSavedFile(status)
  }
  if (status === 'missing') {
    await write(async () => {
      if ((await AsyncStorage.getItem(id)) === raw) {
        await AsyncStorage.removeItem(id)
      }
    }).catch(() => undefined)
    return { status, file: undefined } as const
  }
  return { status, file } as const
}
export function downloadSample(task?: Task): FileProgress | undefined {
  if (!task) {
    return undefined
  }
  return {
    ...(task.progress ?? { bytes: 0, total: 0 }),
    state:
      task.paused || task.fallback
        ? 'paused'
        : task.waiting
          ? 'waiting'
          : task.changed
            ? 'changed'
            : 'running'
  }
}
