import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isAutosaveSuspendedForFile } from '@/lib/editor/autosave/editor-autosave'
import { fileMemberReason } from '@/lib/workspace/ownership/bot-member-limit'
import type { FileWriteDiskConflict } from '#shared/file-write/file-write-disk-precondition'
import type { AutoSaveHolds } from '../../autosave/editor-autosave-holds'
import { isChatStoreFile, savesIntoChat } from '@/lib/files/access/chat-store-file'
import type { EditorSaveResult, EditorSaveTrigger } from './editor-save-disk-precondition'
import { markEditorSaveRefusal } from './editor-save-rebaseline'
import { sameEditorSaveResource } from './editor-save-writer-view'

/** Whether this tab may not be saved by this trigger, whatever its text; throws when the user should hear why. */
export function refusesEditorSave(
  state: AppState,
  file: OpenFile,
  trigger: EditorSaveTrigger,
  holds: Pick<AutoSaveHolds, 'isHeld'>
): boolean {
  // Read-only artifact tabs must never write agent-owned files.
  if (file.readOnly === true) {
    return true
  }
  if (
    isChatStoreFile(file) &&
    savesIntoChat(file) !== true &&
    (trigger === 'autosave' || trigger === 'restart')
  ) {
    return true
  }
  if (file.pendingOwnerMigration === true) {
    if (trigger === 'autosave') {
      return true
    }
    throw new Error('This file is still restoring its workspace owner. Try saving again.')
  }
  const memberReason = fileMemberReason(state, file)
  if (memberReason && trigger !== 'autosave') {
    throw new Error(memberReason)
  }
  // Explicit saves bypass autosave suspension but remain guarded; only Overwrite grants conflict consent.
  return (
    trigger === 'autosave' && (isAutosaveSuspendedForFile(file, state) || holds.isHeld(state, file))
  )
}

/** Marks the record whose write the disk refused, and says what the save came to. */
export function settleRefusedEditorWrite(
  state: AppState,
  source: OpenFile,
  recordViewIds: readonly string[],
  trigger: EditorSaveTrigger,
  diskConflict: FileWriteDiskConflict
): EditorSaveResult {
  // Explicit saves request conversion rather than suspending autosave.
  if (
    diskConflict === 'not-utf8' &&
    (trigger === 'user' || trigger === 'stage' || trigger === 'overwrite')
  ) {
    return 'not-utf8'
  }
  const entitled = state.openFiles.find(
    (file) => recordViewIds.includes(file.id) && sameEditorSaveResource(state, source, file)
  )
  if (entitled) {
    markEditorSaveRefusal(state, entitled, diskConflict)
  }
  return diskConflict === 'not-utf8' ? 'failed' : 'blocked-stale'
}
