import { useEffect, useSyncExternalStore } from 'react'
import {
  createDownloadMeter,
  probeAttachmentSize
} from '../../../../src/shared/attachment-text/download-progress'
import {
  FileShareRefusedError,
  type FileSharer
} from '../../platform/file-sharing/file-sharer-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { attachmentDownload, type DownloadState } from './attachment-download'
import { mobileChatFileKey, useMobileChatFileEdit } from '../chat-files/mobile-chat-file-edits'
import { createMobileChatAttachmentReader } from './mobile-chat-attachment-read'

// A cancelled download reads as idle: the card goes back to how it was before it.
export type MobileBotFileState =
  | Exclude<DownloadState, { status: 'cancelled' | 'done' }>
  | { status: 'done' | 'idle' }

// A status read can fail while the phone app is still starting; a saved file must not stay offered as a download.
const STATUS_RETRY_MS = [1000, 3000, 10_000]
const IDLE: MobileBotFileState = { status: 'idle' }
// Module state, so a save keeps its card's progress while the transcript recycles the row. By version:
// a copy saved before an edit isn't this file.
const states = new Map<string, MobileBotFileState>()
const jobs = new Map<string, ReturnType<typeof attachmentDownload>>()
const listeners = new Set<() => void>()
const sizes = new Map<string, Promise<number | null>>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(key: string, state: MobileBotFileState) {
  if (state.status === 'idle') {
    states.delete(key)
  } else {
    states.set(key, state)
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useMobileBotFileState(
  path: string,
  sharer?: FileSharer | null
): MobileBotFileState {
  const key = mobileChatFileKey(path, useMobileChatFileEdit(path)?.revision ?? 0)
  useEffect(() => {
    const status = sharer?.status
    if (!status || jobs.has(key)) {
      return
    }
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    const meter = createDownloadMeter(Date.now)
    async function refresh() {
      const asked = states.get(key)
      const sample = await status!(path)
      if (disposed || jobs.has(key)) {
        return
      }
      if (!sample?.state) {
        // A save that ended while this was asked is newer than the answer.
        if (
          states.get(key) === asked &&
          (asked?.status === 'running' || (sharer?.open && asked?.status === 'done'))
        ) {
          publish(key, IDLE)
        }
        return
      }
      if (sample.state === 'done') {
        publish(key, { status: 'done' })
        return
      }
      publish(key, {
        status: 'running',
        phase: sample.state,
        progress: meter(sample.bytes, sample.total)
      })
      timer = setTimeout(check, sample.state === 'paused' ? 1500 : 500)
    }
    function check() {
      clearTimeout(timer)
      refresh().then(
        () => {
          failures = 0
        },
        () => {
          const delay = STATUS_RETRY_MS[failures++]
          if (!disposed && delay !== undefined) {
            timer = setTimeout(check, delay)
          }
        }
      )
    }
    check()
    const stopReconnect = sharer.open
      ? sharer.onReconnect?.(() => {
          if (!states.has(key)) {
            failures = 0
            check()
          }
        })
      : undefined
    return () => {
      disposed = true
      stopReconnect?.()
      clearTimeout(timer)
    }
  }, [key, path, sharer])
  return useSyncExternalStore(subscribe, () => states.get(key) ?? IDLE)
}

export function startMobileBotFileDownload(sharer: FileSharer, path: string): void {
  const key = mobileChatFileKey(path)
  const previous = states.get(key)
  if (jobs.has(key) && !(previous?.status === 'running' && previous.phase === 'paused')) {
    return
  }
  jobs.get(key)?.detach()
  const job = attachmentDownload(sharer, path, (state) => {
    if (state.status !== 'running') {
      jobs.delete(key)
    }
    publish(
      key,
      state.status === 'running' || state.status === 'failed'
        ? state
        : state.status === 'done'
          ? { status: 'done' }
          : IDLE
    )
  })
  jobs.set(key, job)
  void job.start()
}

/** Records a save made outside the card, so the card offers the file too. */
export function markMobileBotFileSaved(path: string): void {
  publish(mobileChatFileKey(path), { status: 'done' })
}

/** Opens the saved copy in an app the user picks, or its folder; rejects with copy the card can show. */
export async function openMobileBotFile(
  sharer: FileSharer,
  path: string,
  folder?: true
): Promise<void> {
  const key = mobileChatFileKey(path)
  const previous = states.get(key)
  try {
    await sharer.open?.({ attachmentPath: path, ...(folder ? { folder } : {}) })
  } catch (error) {
    if (
      error instanceof FileShareRefusedError &&
      error.resetDownload &&
      previous === states.get(key)
    ) {
      publish(key, { status: 'failed', error })
      return
    }
    throw error
  }
}

export function cancelMobileBotFileDownload(path: string, sharer?: FileSharer | null): void {
  const key = mobileChatFileKey(path)
  const job = jobs.get(key)
  if (job) {
    job.cancel()
    return
  }
  sharer?.cancel(path)
  publish(key, IDLE)
}

/** The file's size from a one-byte read, once per version; null when the host can't say. */
export function mobileBotFileSize(client: RpcClient | null, path: string): Promise<number | null> {
  const key = mobileChatFileKey(path)
  let size = sizes.get(key)
  if (!size) {
    size = client
      ? probeAttachmentSize(createMobileChatAttachmentReader(client), path).catch(() => {
          sizes.delete(key)
          return null
        })
      : Promise.resolve(null)
    if (client) {
      sizes.set(key, size)
    }
  }
  return size
}
