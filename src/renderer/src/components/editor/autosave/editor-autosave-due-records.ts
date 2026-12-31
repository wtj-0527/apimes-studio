import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { savesIntoChat } from '@/lib/files/access/chat-store-file'
import { editorBytesEdits, hasEditorBytesDraft } from '../save/bytes/editor-bytes-documents'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import {
  canAutoSaveOpenFile,
  isAutosaveSuspendedForFile
} from '@/lib/editor/autosave/editor-autosave'

/** `stamp` tells one state of the edits from the next. */
export type EditorAutoSaveDue = { file: OpenFile; draft: string; stamp: string }

/** Choose the first autosave-capable view per record; read-only/preview siblings must not cancel that record’s timer. */
export function editorAutoSaveDueRecords(
  state: AppState,
  isHeld: (state: AppState, file: OpenFile) => boolean
): Map<string, EditorAutoSaveDue> {
  const due = new Map<string, EditorAutoSaveDue>()
  const autoSave = state.settings?.editorAutoSave === true
  const decided = new Set<string>()
  for (const file of state.openFiles) {
    const key = editorBufferIdOfView(state, file.id)
    // A chat's file always saves itself: everyone in the chat, its agent too, reads that one copy.
    if (decided.has(key) || !canAutoSaveOpenFile(file) || !(autoSave || savesIntoChat(file))) {
      continue
    }
    decided.add(key)
    const draft = state.editorDrafts[file.id]
    const bytes = draft === undefined && savesIntoChat(file) && hasEditorBytesDraft(file.id)
    if (
      file.isDirty &&
      (draft !== undefined || bytes) &&
      // Why: suspension holds until the user picks a side via the banner (or saves manually).
      !isAutosaveSuspendedForFile(file, state) &&
      !isHeld(state, file)
    ) {
      due.set(key, {
        file,
        draft: draft ?? '',
        stamp: draft ?? `bytes:${editorBytesEdits(file.id) ?? 0}`
      })
    }
  }
  return due
}
