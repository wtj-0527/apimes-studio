// Writes an editor tab's edits into the chat's own file, never over a version the tab hasn't seen.
import { saveChatFile } from '@/runtime/files/chat-files/chat-file-client'
import { chatFileTarget } from '@/lib/files/access/chat-store-file'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ChatFileBase } from '#shared/chat-files/chat-file-edit'
import type { FileWriteResult } from '#shared/file-write/file-write-disk-precondition'
import type { EditorSaveTrigger } from '../queue/editor-save-disk-precondition'
import {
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
  setChatFileSaveStatus(file, { state: 'saving' })
  try {
    const saved = await saveChatFile(
      chatFileTarget(file),
      {
        path: file.filePath,
        content,
        ...(base ? { base } : {}),
        overwrite: trigger === 'overwrite',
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
        setChatFileSaveStatus(file, { state: 'deleted' })
        return { ok: false, diskConflict: 'missing' }
      case 'not-utf8':
        setChatFileSaveStatus(file, null)
        return { ok: false, diskConflict: 'not-utf8' }
    }
  } catch (error) {
    noteChatFileSaveError(file, error)
    throw error
  }
}
