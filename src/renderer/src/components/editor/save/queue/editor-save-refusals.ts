import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isAutosaveSuspendedForFile } from '@/lib/editor/autosave/editor-autosave'
import { fileMemberReason, plainFileMemberReason } from '@/lib/workspace/ownership/bot-member-limit'
import type { FileWriteDiskConflict } from '#shared/file-write/file-write-disk-precondition'
import type { AutoSaveHolds } from '../../autosave/editor-autosave-holds'
import {
  isChatStoreFile,
  isChatStoreFileNow,
  savesIntoChat
} from '@/lib/files/access/chat-store-file'
import { editsGoIntoChat } from '../chat-files/chat-file-save'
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
  if (refusedToMember(fileMemberReason(state, file), trigger)) {
    return true
  }
  // Explicit saves bypass autosave suspension but remain guarded; only Overwrite grants conflict consent.
  return (
    trigger === 'autosave' && (isAutosaveSuspendedForFile(file, state) || holds.isHeld(state, file))
  )
}

/** The same for a save that turned out not to go into a chat, whatever it was let through as. */
const refusesPlainEditorSave = (
  state: AppState,
  file: OpenFile,
  trigger: EditorSaveTrigger
): boolean => refusedToMember(plainFileMemberReason(state, file), trigger)

/** Where a save goes: into the chat, to a copy of the chat's file, or over the file; null when refused. */
export async function editorSaveRoute(
  getState: () => AppState,
  file: OpenFile,
  onThisComputer: boolean,
  trigger: EditorSaveTrigger
): Promise<'chat' | 'copy' | 'file' | null> {
  const inChatStore = await isChatStoreFileNow(file, onThisComputer)
  if (inChatStore && (await editsGoIntoChat(file))) {
    return 'chat'
  }
  if (refusesPlainEditorSave(getState(), file, trigger)) {
    return null
  }
  if (!inChatStore) {
    return 'file'
  }
  return trigger === 'autosave' || trigger === 'restart' ? null : 'copy'
}

function refusedToMember(reason: string | null, trigger: EditorSaveTrigger): boolean {
  if (reason !== null && trigger !== 'autosave') {
    throw new Error(reason)
  }
  return reason !== null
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
