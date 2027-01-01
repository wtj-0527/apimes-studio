import type { Task, Result } from './download-results'
import { rememberDownload, downloadSample } from './download-results'
import { AppState, Alert, Platform } from 'react-native'
import {
  filePreviewForPath,
  streamsPreviewByRange
} from '../../../../src/shared/file-preview/file-preview-kind'
import { runTransfer } from './run-transfer'
import { backgroundClient } from './background-client'
import { attachJob, finish, hasLease, schedule } from './android-jobs'
import { loadHostCatalog, peekHosts } from '../../host-catalog/host-store'
import { translate } from '../../i18n/mobile-i18n'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import { pairedPeerFingerprint } from '../../transport/encryption/paired-peer-fingerprint'
import type { HostFileRequest } from '../host-file-handoff/native-host-file-handoff'
import {
  downloadKey,
  downloadRecord,
  persist,
  saveRequest,
  restore,
  restoredProgress,
  readyDownload
} from './download-file'
import { DownloadQueue } from './download-state'
import { onDownloadHostRemoved } from './host-removal'

let context: RpcClientContextValue | undefined
let initialized = false
const queue = new DownloadQueue<Task>((task, error) => {
  if (!task.promise) {
    Alert.alert(
      task.name,
      translate('downloads.failed', 'Download failed. Check free space and try again.')
    )
  }
  finish(task.id, 'failed')
  task.reject?.(error)
  if (task.paused || (task.progress?.bytes && !(error instanceof BridgeNativeVerbRefusedError))) {
    task.promise = undefined
    task.reject = undefined
    task.resolve = undefined
    task.paused = true
    task.waiting = false
    task.fallback = false
  } else {
    discard(task)
  }
  selectOwner()
})
export const currentDownload = () => queue.runnable() ?? queue.tasks[0]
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
  finish(task.id, 'cancel')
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
export function downloadStatus(key: string) {
  return downloadSample(queue.tasks.find((t) => t.key === key))
}
export function downloadProgress(key: string) {
  return queue.tasks.find((t) => t.key === key)?.progress
}
function initialize() {
  if (initialized) {
    return
  }
  const records = restore()
  if (records.length) {
    void loadHostCatalog()
      .then((hosts) => {
        for (const task of queue.tasks.slice()) {
          const host = hosts.find((h) => h.id === task.hostId)
          if (!host) {
            cancel(task)
          }
        }
      })
      .catch(() => {})
  }
  initialized = true
  for (const record of records) {
    queue.add({
      ...record,
      progress: restoredProgress(record),
      paused: Platform.OS !== 'ios' || !!readyDownload(record)
    })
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
  } else if ('source' in request && request.source) {
    // Resumed from a chat: a record an earlier version wrote, or one started elsewhere, learns it.
    task.request = request
    try {
      saveRequest(task)
    } catch {
      /* The notification of this run still knows it. */
    }
  }
  const target = task
  target.promise ??= new Promise<Result>((resolve, reject) => {
    target.resolve = resolve
    target.reject = reject
  })
  target.paused = false
  target.fallback = false
  schedule(target)
  selectOwner()
  return { key, promise: target.promise }
}
function selectOwner() {
  const task = queue.runnable()
  if (!task) {
    queue.handoff()
    return
  }
  if (context && AppState.currentState === 'active') {
    task.fallback = false
    schedule(task)
    queue.handoff(foreground)
    return
  }
  const leased = queue.runnable((item) => hasLease(item.id))
  if (leased) {
    leased.fallback = false
    queue.handoff(background, leased)
    return
  }
  task.fallback = !task.waiting
  queue.handoff()
}
export function mountDownloads(ctx: RpcClientContextValue) {
  initialize()
  context = ctx
  selectOwner()
  const sub = AppState.addEventListener('change', () => {
    selectOwner()
  })
  const focus = Platform.OS === 'android' ? AppState.addEventListener('focus', selectOwner) : null
  return () => {
    focus?.remove()
    sub.remove()
    context = undefined
    selectOwner()
  }
}
async function foreground(task: Task, signal: AbortSignal) {
  const ctx = context!
  const token = {}
  const local = Platform.OS === 'ios' ? readyDownload(task) : undefined
  if (!local) {
    ctx.acquire(task.hostId, token)
  }
  try {
    await runTransfer(
      task,
      signal,
      () => ctx.getExistingClient(task.hostId),
      false,
      cancel,
      (saved) => complete(task, saved),
      local
    )
  } finally {
    if (!local) {
      ctx.release(task.hostId, token)
    }
    if (task.paused) {
      selectOwner()
    }
  }
}

async function complete(task: Task, saved: Result) {
  if (!queue.tasks.includes(task)) {
    return
  }
  if (Platform.OS === 'android') {
    if (!saved) {
      throw new Error('Missing download location')
    }
    await rememberDownload(task, { ...saved, size: task.progress?.total })
    if (!queue.tasks.includes(task)) {
      return
    }
  }
  if (
    'attachmentPath' in task.request &&
    streamsPreviewByRange(filePreviewForPath(task.request.attachmentPath))
  ) {
    const cache = await import('./saved-media').catch(() => null)
    if (!queue.tasks.includes(task)) {
      return
    }
    cache?.retainSavedMedia(task)
  }
  finish(task.id, 'done', saved)
  if (task.changed && AppState.currentState !== 'active') {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        listener.remove()
        Alert.alert(
          task.name,
          translate('downloads.changed', 'File changed. Restarted from the beginning.')
        )
      }
    })
  }
  task.resolve?.(saved)
  discard(task)
  selectOwner()
}
function fallback(task: Task) {
  task.fallback = true
  finish(task.id, 'paused')
  selectOwner()
}
async function background(task: Task, signal: AbortSignal) {
  try {
    const session = await backgroundClient(
      task,
      signal,
      context?.getExistingClient(task.hostId) ?? null,
      () => fallback(task)
    )
    if (!session) {
      return
    }
    try {
      await runTransfer(
        task,
        signal,
        () => session.client,
        true,
        cancel,
        (saved) => complete(task, saved)
      )
    } finally {
      session.close()
    }
  } catch {
    // A failed headless attempt leaves the verified prefix for foreground recovery.
  } finally {
    if (!signal.aborted && currentDownload() === task) {
      fallback(task)
    }
  }
}
export async function runAndroidJob(id: string) {
  initialize()
  const task = queue.tasks.find((item) => item.id === id)
  if (!task) {
    finish(id, 'cancel')
    return
  }
  await attachJob(id, (reason) => {
    if (reason === 'cancel') {
      cancel(task)
      return
    }
    if (reason === 'user') {
      task.paused = true
    }
    if (reason === 'start') {
      task.paused = false
    }
    task.waiting = reason === 'network'
    task.fallback = reason === 'paused'
    selectOwner()
  })
}
