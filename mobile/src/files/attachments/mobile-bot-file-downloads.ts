import { useSyncExternalStore } from 'react'
import { probeAttachmentSize } from '../../../../src/shared/attachment-text/download-progress'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { attachmentDownload, type DownloadState } from './attachment-download'
import { createMobileChatAttachmentReader } from './mobile-chat-attachment-read'

// A cancelled download reads as idle: the card goes back to how it was before it.
export type MobileBotFileState =
  | Exclude<DownloadState, { status: 'cancelled' | 'done' }>
  | { status: 'done' | 'idle' }

const IDLE: MobileBotFileState = { status: 'idle' }
// Module state, so a save keeps its card's progress while the transcript recycles the row.
const states = new Map<string, MobileBotFileState>()
const jobs = new Map<string, ReturnType<typeof attachmentDownload>>()
const listeners = new Set<() => void>()
const sizes = new Map<string, Promise<number | null>>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMobileBotFileState(path: string): MobileBotFileState {
  return useSyncExternalStore(subscribe, () => states.get(path) ?? IDLE)
}

export function startMobileBotFileDownload(sharer: FileSharer, path: string): void {
  let job = jobs.get(path)
  if (!job) {
    job = attachmentDownload(sharer, path, (state) => {
      if (state.status === 'running' || state.status === 'failed') {
        states.set(path, state)
      } else if (state.status === 'done') {
        states.set(path, { status: 'done' })
      } else {
        states.delete(path)
      }
      listeners.forEach((listener) => listener())
    })
    jobs.set(path, job)
  }
  void job.start()
}

/** Opens the saved copy in an app the user picks; rejects with copy the card can show. */
export function openMobileBotFile(sharer: FileSharer, path: string): Promise<void> {
  return sharer.open ? sharer.open({ attachmentPath: path }) : Promise.resolve()
}

export function cancelMobileBotFileDownload(path: string): void {
  jobs.get(path)?.cancel()
}

/** The file's size from a one-byte read, once per file; null when the host can't say. */
export function mobileBotFileSize(client: RpcClient | null, path: string): Promise<number | null> {
  let size = sizes.get(path)
  if (!size) {
    size = client
      ? probeAttachmentSize(createMobileChatAttachmentReader(client), path).catch(() => {
          sizes.delete(path)
          return null
        })
      : Promise.resolve(null)
    if (client) {
      sizes.set(path, size)
    }
  }
  return size
}
