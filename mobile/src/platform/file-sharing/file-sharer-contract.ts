import type { AttachmentTextChunk } from '../../../../src/shared/attachment-text/attachment-text-source'

type SharedFile = { worktreeId: string; relativePath: string }

// cancel stops a download the user walked away from, so no share sheet opens over the next screen.
export type FileProgress = {
  bytes: number
  total: number
  state?: 'running' | 'waiting' | 'paused' | 'changed' | 'done'
}
export type DownloadTarget = string | { worktreeId: string; relativePath: string }
export type FileSharer = {
  readSavedMedia?: (
    path: string,
    offset: number,
    length: number
  ) => Promise<AttachmentTextChunk | undefined>
  status?: (path: DownloadTarget) => Promise<FileProgress | undefined>
  progress: (target?: DownloadTarget) => Promise<FileProgress | undefined>
  share: (
    file: { worktreeId: string; relativePath: string; save?: true } | { attachmentPath: string }
  ) => Promise<void>
  cancel: (target?: DownloadTarget) => void
  /** Android: opens a saved chat attachment in an app the user picks, or its folder. Throws FileShareRefusedError with copy to show. */
  open?: (
    file: { attachmentPath: string; folder?: true } | Exclude<DownloadTarget, string>
  ) => Promise<void>
  /** Android: whether an app here opens folders; undefined when the phone app can't tell. */
  opensFolders?: () => Promise<boolean | undefined>
  /** Calls back each time the computer is reachable again, when a saved copy without a record can be checked. */
  onReconnect?: (listener: () => void) => () => void
  /** Copies a video into the gallery; null where the phone or its app cannot. */
  saveVideo: ((file: SharedFile) => Promise<void>) | null
  cancelVideoSave: () => void
}

// A refusal retrying cannot fix (too large, outdated host), with copy the page can show as is.
export class FileShareRefusedError extends Error {
  constructor(
    message: string,
    readonly resetDownload = false
  ) {
    super(message)
    this.name = 'FileShareRefusedError'
  }
}

// The user backed out of the save (Android's folder picker): the card goes back to ready, not failed.
export class FileShareCancelledError extends Error {
  constructor() {
    super('the save was cancelled')
    this.name = 'FileShareCancelledError'
  }
}
