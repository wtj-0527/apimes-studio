// Writes an editor tab's edits into the chat's own file, never over a version the tab hasn't seen.
import { saveOpenChatFile } from '@/lib/files/access/chat-file-save-attempts'
import { savesIntoChatNow } from '@/lib/files/access/chat-store-file'
import {
  recordSelfWrite,
  SELF_WRITE_REMOTE_TTL_MS
} from '@/lib/editor/external-changes/editor-self-write-registry'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { hasPendingEditorBufferChange } from '@/store/slices/editor/buffers/editor-pending-flush'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  isChatFileNoOriginalError,
  isChatFileNotRestorableError,
  type ChatFileBase
} from '#shared/chat-files/chat-file-edit'
import { errorMessage } from '#shared/errors/error-message'
import type { FileWriteResult } from '#shared/file-write/file-write-disk-precondition'
import type { EditorSaveTrigger } from '../queue/editor-save-disk-precondition'
import {
  chatFileSaveStatus,
  noteChatFileSaveError,
  setChatFileSaveStatus
} from '@/lib/files/access/chat-file-save-status'

export type ChatFileWrite = FileWriteResult & {
  /** The text now in the chat, where someone else's edits were merged into the tab's. */
  merged?: string
}

export async function writeToChatFile(
  file: OpenFile,
  content: Uint8Array,
  base: ChatFileBase | undefined,
  trigger: EditorSaveTrigger,
  beforeSend: () => void
): Promise<ChatFileWrite> {
  // The file may be there again since it was seen deleted; then the person compares first.
  const before = chatFileSaveStatus(file)
  const revive = trigger === 'overwrite' && before?.state === 'deleted'
  setChatFileSaveStatus(file, { state: 'saving' })
  try {
    const saved = await saveOpenChatFile(
      file,
      {
        content,
        ...(base ? { base } : {}),
        revive,
        overwrite: trigger === 'overwrite' && !revive,
        convert: trigger === 'convert'
      },
      beforeSend
    )
    switch (saved.status) {
      case 'saved':
        setChatFileSaveStatus(file, {
          state: 'saved',
          ...(saved.merged ? { merged: saved.merged.by } : {})
        })
        return { ok: true, ...(saved.merged ? { merged: saved.merged.content } : {}) }
      case 'conflict':
        setChatFileSaveStatus(file, {
          state: 'conflict',
          revision: saved.revision,
          by: saved.by
        })
        return { ok: false, diskConflict: 'changed' }
      case 'missing':
        setChatFileSaveStatus(file, before?.state === 'deleted' ? before : { state: 'deleted' })
        return { ok: false, diskConflict: 'missing' }
      case 'not-utf8':
        setChatFileSaveStatus(file, null)
        return { ok: false, diskConflict: 'not-utf8' }
    }
  } catch (error) {
    if (isChatFileNotRestorableError(errorMessage(error))) {
      setChatFileSaveStatus(file, { state: 'deleted', unrestorable: true })
      return { ok: false, diskConflict: 'missing' }
    }
    noteChatFileSaveError(file, error)
    if (isChatFileNoOriginalError(errorMessage(error))) {
      // The tab then says so, and offers to save a copy.
      void savesIntoChatNow(file).catch(() => {})
    }
    throw error
  }
}

/** Whether its computer takes this tab's edits; one that can't be reached is said on the tab. */
export const editsGoIntoChat = (file: OpenFile): Promise<boolean> =>
  savesIntoChatNow(file).catch((error: unknown) => {
    noteChatFileSaveError(file, error)
    throw error
  })

/** `merged` only where it is not `text` itself. */
export async function writeTextToChatFile(
  file: OpenFile,
  text: string,
  trigger: EditorSaveTrigger,
  beforeSend: () => void
): Promise<ChatFileWrite> {
  const signature = file.lastKnownDiskSignature
  const { merged, ...written } = await writeToChatFile(
    file,
    new TextEncoder().encode(text),
    signature === undefined ? undefined : { signature },
    trigger,
    beforeSend
  )
  return merged === undefined || merged === text ? written : { ...written, merged }
}

/** Puts the merged text in the tab; false when its person has typed on since `sent`. */
export function showMergedChatText(
  state: AppState,
  file: OpenFile,
  sent: string,
  merged: string
): boolean {
  if (
    (state.editorDrafts[file.id] ?? sent) !== sent ||
    hasPendingEditorBufferChange(state, file.id)
  ) {
    // The newer text never saw the merge; the chat's host merges it in turn from what was sent.
    state.setLastKnownDiskSignature(file.id, getWrittenContentDiskSignature(sent))
    return false
  }
  recordSelfWrite(file.filePath, merged, file.runtimeEnvironmentId, SELF_WRITE_REMOTE_TTL_MS)
  state.setEditorDraft(file.id, merged)
  return true
}
