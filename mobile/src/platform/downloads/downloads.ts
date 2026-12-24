import { AppState, Platform, Alert } from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { loadHostCatalog, peekHosts } from '../../host-catalog/host-store'
import { translate } from '../../i18n/mobile-i18n'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { pairedPeerFingerprint } from '../../transport/encryption/paired-peer-fingerprint'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostFileRequest } from '../host-file-handoff/native-host-file-handoff'
import { createDownloadScreenLock } from '../file-sharing/download-screen-lock'
import {
  saveAndroidAttachment,
  type SavedAndroidAttachment
} from '../file-sharing/save-android-attachment'
import { shareFile } from '../../../modules/apimes-mobile-web-shell/src/index'
import {
  downloadKey,
  downloadRecord,
  persist,
  restore,
  transfer,
  type DownloadRecord
} from './download-file'
import { DownloadQueue } from './download-state'
import { onDownloadHostRemoved } from './host-removal'

const hold = createDownloadScreenLock({
  activate: activateKeepAwakeAsync,
  deactivate: deactivateKeepAwake
})
type Result = SavedAndroidAttachment | undefined
type Task = DownloadRecord & {
  progress?: { bytes: number; total: number }
  waiting?: boolean
  changed?: boolean
  paused?: boolean
  resolve?: (result: Result) => void
  reject?: (error: unknown) => void
  promise?: Promise<Result>
}
let context: RpcClientContextValue | undefined
let initialized = false
const subscribers = new Set<() => void>()
let revision = 0
export const snapshot = () => revision
export function subscribe(fn: () => void) {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}
function publish() {
  revision++
  for (const fn of subscribers) {
    fn()
  }
}
const queue = new DownloadQueue<Task>(publish, (task, error) => {
  if (!task.promise) {
    Alert.alert(
      task.name,
      translate('downloads.failed', 'Download failed. Check free space and try again.')
    )
  }
  task.reject?.(error)
  discard(task)
  selectOwner()
})
export const currentDownload = () => queue.tasks[0]
function discard(task: Task) {
  queue.remove(task)
  try {
    if (task.dir.exists) {
      task.dir.delete()
    }
  } catch {
    /* Clean up expired files at startup. */
  }
}
function cancel(task: Task) {
  task.reject?.(new BridgeNativeVerbRefusedError('native_save_cancelled', 'Download cancelled'))
  discard(task)
  selectOwner()
}
export function cancelDownload(key: string) {
  const task = queue.tasks.find((t) => t.key === key)
  if (task) {
    cancel(task)
  }
}
export function downloadProgress(key: string) {
  return queue.tasks.find((t) => t.key === key)?.progress
}
function initialize() {
  if (initialized) {
    return
  }
  const records = restore()
  initialized = true
  for (const record of records) {
    queue.add({ ...record, paused: true })
  }
  onDownloadHostRemoved((id) => {
    for (const task of queue.tasks.filter((item) => item.hostId === id)) {
      cancel(task)
    }
  })
}
export function enqueue(hostId: string, request: HostFileRequest) {
  initialize()
  const peer =
    context?.getAllClients().find((c) => c.hostId === hostId)?.pairedPeerFingerprint ??
    pairedPeerFingerprint(peekHosts()?.find((h) => h.id === hostId)?.publicKeyB64 ?? '')
  if (!peer || AppState.currentState !== 'active') {
    throw new Error('Pairing unavailable')
  }
  const key = downloadKey(hostId, request)
  let task = queue.tasks.find((item) => item.key === key)
  if (!task) {
    task = downloadRecord(hostId, peer, request)
    persist(task)
    queue.add(task)
  }
  const target = task
  target.promise ??= new Promise<Result>((resolve, reject) => {
    target.resolve = resolve
    target.reject = reject
  })
  target.paused = false
  selectOwner()
  return { key, promise: target.promise }
}
export function resumeDownload() {
  const task = currentDownload()
  if (task) {
    task.paused = false
  }
  selectOwner()
  publish()
}
function selectOwner() {
  queue.handoff(
    context && AppState.currentState === 'active' && !currentDownload()?.paused
      ? foreground
      : undefined
  )
}
export function mountDownloads(ctx: RpcClientContextValue) {
  initialize()
  context = ctx
  selectOwner()
  const sub = AppState.addEventListener('change', selectOwner)
  return () => {
    sub.remove()
    context = undefined
    selectOwner()
  }
}
function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}
async function foreground(task: Task, signal: AbortSignal) {
  const ctx = context!
  const token = {}
  ctx.acquire(task.hostId, token)
  try {
    await runTransfer(task, signal, () => ctx.getExistingClient(task.hostId))
  } finally {
    ctx.release(task.hostId, token)
  }
}
async function runTransfer(task: Task, signal: AbortSignal, read: () => RpcClient | null) {
  let retry = 0
  while (!signal.aborted) {
    const hosts = await loadHostCatalog().catch(() => null)
    signal.throwIfAborted()
    const host = hosts?.find((h) => h.id === task.hostId)
    if (hosts && (!host || pairedPeerFingerprint(host.publicKeyB64) !== task.peer)) {
      cancel(task)
      return
    }
    const client = read()
    if (!host?.profile || client?.getState() !== 'connected') {
      task.waiting = true
      publish()
      await delay(1500, signal)
      continue
    }
    task.waiting = false
    publish()
    const generation = client.getGeneration?.()
    const release = hold(signal)
    let file
    try {
      file = await transfer(
        task,
        client,
        signal,
        (bytes, total) => {
          const last = task.progress
          task.progress = { bytes, total }
          if (
            !last ||
            Math.floor((last.bytes * 100) / total) !== Math.floor((bytes * 100) / total)
          ) {
            publish()
          }
        },
        () => {
          task.changed = true
          publish()
        }
      )
    } catch (error) {
      signal.throwIfAborted()
      if (
        error instanceof BridgeNativeVerbRefusedError ||
        /ENOSPC|disk write|no space/i.test(String(error))
      ) {
        throw error
      }
      if (
        client.getState() === 'connected' &&
        generation === client.getGeneration?.() &&
        ++retry > 2
      ) {
        throw error
      }
      task.waiting = true
      publish()
      await delay(2000 * Math.max(1, retry), signal)
      continue
    } finally {
      release()
    }
    signal.throwIfAborted()
    if (AppState.currentState !== 'active') {
      queue.handoff()
      return
    }
    const saved = Platform.OS === 'android' ? await saveAndroidAttachment(file) : undefined
    if (Platform.OS !== 'android') {
      await shareFile(file.uri, file.type || 'application/octet-stream')
    }
    task.resolve?.(saved)
    discard(task)
    selectOwner()
    return
  }
}
