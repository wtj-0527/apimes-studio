import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { flushPendingEditorBuffer } from '@/store/slices/editor/buffers/editor-pending-flush'
import { editorMoveOwnerFromContext } from '@/lib/editor/file-operations/open-editor-move-owner'
import { remapOpenEditorTabsForPathChange } from '@/lib/editor/file-operations/remap-open-editor-tabs-for-path-change'
import { saveEditedBotFile } from '@/components/native-chat/media/files/bot-file-download-store'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'

/** The user backed out of choosing where the copy goes; their edits stay in the tab. */
export class EditorSaveCanceledError extends Error {
  constructor() {
    super('The save was canceled.')
    this.name = 'EditorSaveCanceledError'
  }
}

/** A file kept with a chat message, which everyone in the chat reads: it is never written. */
export function isChatOriginal(file: Pick<OpenFile, 'filePath'>): boolean {
  return isCommittedAgentSessionAttachmentPath(file.filePath)
}

type SavedCopy = { path: string; context: RuntimeFileOperationArgs }
const copies = new Map<string, SavedCopy>()

/** Writes the edited content to a copy the user places, instead of to the chat's original. */
export async function saveChatOriginalCopy(
  file: OpenFile,
  context: RuntimeFileOperationArgs,
  bytes: Uint8Array
): Promise<void> {
  if (context.target.kind !== 'local' || context.connectionId) {
    throw new Error('A chat file on another computer cannot be saved from here.')
  }
  const path = await saveEditedBotFile(file.filePath, bytes)
  if (path === null) {
    throw new EditorSaveCanceledError()
  }
  copies.set(file.id, { path, context })
}

/** Points the tab at the copy its save made. Runs after the save settled, so nothing unsaved moves. */
export function showSavedChatCopy(getState: () => AppState, file: OpenFile): void {
  const copy = copies.get(file.id)
  if (!copy) {
    return
  }
  copies.delete(file.id)
  const moved = remapOpenEditorTabsForPathChange({
    fromPath: file.filePath,
    toPath: copy.path,
    worktreePath: copy.context.worktreePath ?? '',
    worktreeId: file.worktreeId,
    owner: editorMoveOwnerFromContext(copy.context, file.worktreeId)
  })
  if (!moved.ok) {
    // Text typed while the copy was written is only in this tab, so it stays open to save again.
    flushPendingEditorBuffer(getState(), file.id)
    if (getState().openFiles.find((open) => open.id === file.id)?.isDirty) {
      return
    }
    // The copy replaced a file that already has a tab, which shows it.
    const existing = getState().openFiles.find((open) => open.filePath === copy.path)
    getState().closeFile(file.id)
    if (existing) {
      getState().setActiveFile(existing.id)
    }
  }
}

export function forgetSavedChatCopy(fileId: string): void {
  copies.delete(fileId)
}
