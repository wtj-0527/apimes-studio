// What a person can choose when their edits can't go into the chat's file by themselves.
import { errorMessage } from '#shared/errors/error-message'
import { toast } from 'sonner'
import { startBotFileDownload } from '@/components/native-chat/media/files/bot-file-download-store'
import { translate } from '@/i18n/i18n'
import { chatFileTarget } from '@/lib/files/access/chat-store-file'
import { setChatFileSaveStatus } from '@/lib/files/access/chat-file-save-status'
import {
  forgetOpenChatFileSaves,
  saveOpenChatFile
} from '@/lib/files/access/chat-file-save-attempts'
import { useAppStore } from '@/store/index'
import { flushPendingEditorBuffer } from '@/store/slices/editor/buffers/editor-pending-flush'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { reloadTabContentFromDisk } from '../../external-changes/ExternalFileChangeBanner'
import { editorBytesDocument, hasEditorBytesDraft } from '../bytes/editor-bytes-documents'
import { attemptEditorFileSave } from '../commands/editor-file-save-attempt'
import { saveChatFileAs } from '../originals/chat-original-copy'
import { editorModelDraftHolder } from '../queue/editor-save-disk-precondition'

/** The tab, or the one sharing its text that holds the unsaved edits, with those edits. */
function unsavedEdits(file: OpenFile): { holder: OpenFile; content: string | Uint8Array } | null {
  flushPendingEditorBuffer(useAppStore.getState(), file.id)
  const state = useAppStore.getState()
  const live = state.openFiles.find(({ id }) => id === file.id)
  if (!live) {
    return null
  }
  const holder = editorModelDraftHolder(state, live) ?? live
  const text = state.editorDrafts[holder.id]
  if (text !== undefined) {
    return { holder, content: text }
  }
  const bytes = hasEditorBytesDraft(holder.id) ? editorBytesDocument(holder.id)?.bytes : undefined
  return bytes ? { holder, content: bytes } : null
}

/** Shows what the chat has now, once the person's own text is safe among its versions. */
export async function takeLatestFromChat(
  file: OpenFile,
  reloadContent: (file: OpenFile) => void
): Promise<void> {
  const edits = unsavedEdits(file)
  if (edits) {
    const { content } = edits
    try {
      const kept = await saveOpenChatFile(file, {
        content: typeof content === 'string' ? new TextEncoder().encode(content) : content,
        aside: true
      })
      if (kept.status !== 'saved') {
        throw new Error(kept.status)
      }
    } catch {
      toast.error(
        translate(
          'components.editor.chatOriginal.notKept',
          'Your version couldn’t be kept, so nothing changed. Try again.'
        )
      )
      return
    }
    // Typed while it was kept: those words are nowhere else yet.
    if (unsavedEdits(file)?.content !== content) {
      return
    }
  }
  setChatFileSaveStatus(file, null)
  forgetOpenChatFileSaves(file)
  // Its own versions hold the person's text, and the chat says who changed the file.
  reloadTabContentFromDisk(file, reloadContent, true)
}

/** Puts the person's text in the chat's file, over a newer one or where it was deleted. */
export async function saveMineInChat(file: OpenFile): Promise<void> {
  const edits = unsavedEdits(file)
  if (edits && (await attemptEditorFileSave({ fileId: edits.holder.id, overwrite: true }))) {
    useAppStore.getState().setExternalMutation(edits.holder.id, null)
  }
}

export async function retryChatFileSave(file: OpenFile): Promise<void> {
  const edits = unsavedEdits(file)
  if (edits) {
    await attemptEditorFileSave({ fileId: edits.holder.id })
  }
}

export async function saveTabAs(file: OpenFile): Promise<void> {
  const edits = unsavedEdits(file)
  if (!edits) {
    await startBotFileDownload(file.filePath, chatFileTarget(file))
    return
  }
  try {
    await saveChatFileAs(file, edits.content)
  } catch (error) {
    toast.error(errorMessage(error))
  }
}
