import { useSyncExternalStore } from 'react'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'
import { attachmentDownload, type DownloadState } from '../attachments/attachment-download'

/** The one workspace file the phone is keeping: the shell downloads a single file at a time. */
export type WorkspaceFileDownload = {
  key: string
  worktreeId: string
  relativePath: string
  name: string
  state: DownloadState
}

// Module state, so a download keeps its progress while Files and the preview remount.
let current: WorkspaceFileDownload | null = null
let job: ReturnType<typeof attachmentDownload> | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(next: WorkspaceFileDownload | null): void {
  current = next
  listeners.forEach((listener) => listener())
}

export function workspaceFileKey(worktreeId: string, relativePath: string): string {
  return JSON.stringify([worktreeId, relativePath])
}

export function useWorkspaceFileDownload(): WorkspaceFileDownload | null {
  return useSyncExternalStore(subscribe, () => current)
}

/** Starts keeping a workspace file; refused while another is still downloading. */
export function startWorkspaceFileDownload(
  sharer: FileSharer,
  file: { worktreeId: string; relativePath: string; name: string }
): void {
  const key = workspaceFileKey(file.worktreeId, file.relativePath)
  if (current?.state.status === 'running') {
    if (current.key !== key || current.state.phase !== 'paused') {
      return
    }
    job?.detach()
  }
  const target = { worktreeId: file.worktreeId, relativePath: file.relativePath }
  const started = attachmentDownload(sharer, target, (state) => {
    if (job === started) {
      publish({ key, ...file, state })
    }
  })
  job = started
  void started.start()
}

export function cancelWorkspaceFileDownload(): void {
  job?.cancel()
}

/** Clears a finished, failed or cancelled download's card. */
export function dismissWorkspaceFileDownload(): void {
  if (current?.state.status !== 'running') {
    job = null
    publish(null)
  }
}

export async function openWorkspaceFolder(
  sharer: FileSharer,
  file: Pick<WorkspaceFileDownload, 'worktreeId' | 'relativePath' | 'name'>
) {
  const { worktreeId, relativePath, name } = file
  const previous = current
  try {
    await sharer.open?.({ worktreeId, relativePath })
  } catch (error) {
    if (current === previous && current?.state.status !== 'running') {
      publish({
        key: workspaceFileKey(worktreeId, relativePath),
        worktreeId,
        relativePath,
        name,
        state: { status: 'failed', error }
      })
    }
  }
}
