import type { AppStoreApi, EditorSaveQueue } from './editor-save-queue-contract'
import {
  clearScheduledEditorAutoSave,
  createEditorAutoSaveScan
} from '../../autosave/editor-autosave-scan'

import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  APIMES_STUDIO_EDITOR_FILE_SAVED_EVENT,
  type EditorFileSavedDetail
} from '@/lib/editor/autosave/editor-autosave'
import {
  flushEditorViewsForSave,
  hasPendingEditorBufferChange
} from '@/store/slices/editor/buffers/editor-pending-flush'
import { createAutoSaveHolds } from '../../autosave/editor-autosave-holds'
import { editorPhysicalFileKey } from '@/lib/editor/autosave/editor-physical-file-key'
import {
  editorBufferIdOfView,
  editorBufferSiblingViewIds
} from '@/store/slices/editor/buffers/editor-buffer-views'
import {
  clearSelfWrite,
  recordSelfWrite,
  SELF_WRITE_REMOTE_TTL_MS
} from '@/lib/editor/external-changes/editor-self-write-registry'
import {
  getDiskBaselineSignature,
  getWrittenContentDiskSignature
} from '../../../../../../shared/file-write/disk-baseline-signature'
import {
  settleEditorRecordAfterWrite,
  setModelExternalMutation,
  waitForModelBaselineRestamps
} from './editor-save-rebaseline'
import type { FileWriteResult } from '../../../../../../shared/file-write/file-write-disk-precondition'
import {
  editorSavePrecondition,
  editorSaveGrant,
  writeEditorSave,
  type EditorSaveResult,
  type EditorSaveTrigger
} from './editor-save-disk-precondition'
import { refusesEditorSave, settleRefusedEditorWrite } from './editor-save-refusals'
import { editorSaveTransform } from '../transforms/editor-save-transform-pipeline'
import { withEditorFileWriteLock } from './editor-file-write-lock'
import { liveEditorSaveWriter, captureEditorSaveRequest } from './editor-save-writer-view'
import { createEditorSaveSlots, type EditorSaveRequest } from './editor-save-slots'
import { EditorSaveDiscardedError } from '../flush/editor-discard-epoch'
import { isEditDroppedOnClose } from '@/store/slices/editor/closing/edits-dropped-on-close'
import { hasEditorBytesDraft, saveEditorBytesDraft } from '../bytes/editor-bytes-documents'
import { isChatStoreFileNow, savesIntoChatNow } from '@/lib/files/access/chat-store-file'
import { noteChatFileSaveError } from '@/lib/files/access/chat-file-save-status'
import { writeToChatFile } from '../chat-files/chat-file-save'
import { canClientOsOpenWorkspaceFile } from '@/runtime/files/workspace-file-host-routing'
import { saveChatOriginalCopy } from '../originals/chat-original-copy'
import { insertFinalNewlineBeforeSave } from '../transforms/editor-final-newline'

// Keep debounce and settle coordination with the queue to prevent competing saves.
export function createEditorSaveQueue(store: AppStoreApi): EditorSaveQueue {
  const autoSaveTimers = new Map<string, number>()
  const autoSaveScheduledContent = new Map<string, string>()
  let disposed = false

  const recordKeyOf = (fileId: string): string => editorBufferIdOfView(store.getState(), fileId)

  const clearScheduledAutoSave = (key: string): void =>
    clearScheduledEditorAutoSave(autoSaveTimers, autoSaveScheduledContent, key)

  const holds = createAutoSaveHolds(store.getState, () => syncAutoSave())

  const writeSave = async (
    writerId: string,
    writerViewIds: readonly string[],
    request: EditorSaveRequest
  ): Promise<EditorSaveResult> => {
    const { trigger, requestedFromCodeView } = request
    if (!('operation' in request.invocation)) {
      throw request.invocation.error
    }
    const { operation, access } = request.invocation
    const state = store.getState()
    // A writer closed during the lock wait can leave siblings holding the record’s text.
    const liveFile = liveEditorSaveWriter(state, writerId, writerViewIds, trigger, operation.file)
    if (!liveFile) {
      return 'failed'
    }
    const fileId = liveFile.id
    // Track views across mid-write closure and record rekeys, which retain views but change IDs.
    const recordViewIds = [fileId, ...editorBufferSiblingViewIds(state, fileId)]
    if (refusesEditorSave(state, liveFile, trigger, holds)) {
      return 'failed'
    }

    const nothingToWrite = trigger === 'autosave' ? 'failed' : 'written'
    // Check the queued record’s generation before flushing discarded text; rejoined views may now have a different generation.
    const discarded = (): boolean =>
      request.discardGeneration.discarded ||
      (trigger === 'autosave' && isEditDroppedOnClose(fileId))
    if (discarded()) {
      return nothingToWrite
    }
    if (!(await flushEditorViewsForSave(store.getState, fileId, trigger === 'autosave'))) {
      return discarded() ? nothingToWrite : 'failed'
    }
    // Earlier saves or reloads can leave a queued dirty request with nothing to write.
    const isDirty = store.getState().openFiles.find((file) => file.id === fileId)?.isDirty === true
    if (!isDirty && request.requestedDirty && trigger !== 'overwrite') {
      return nothingToWrite
    }
    const buffered = store.getState().editorDrafts[fileId] ?? request.fallbackContent
    const transformed = editorSaveTransform(store, liveFile, request, buffered)
    const transformedContent = transformed ? await transformed : buffered
    if (
      trigger === 'autosave' &&
      hasPendingEditorBufferChange(store.getState(), fileId) &&
      liveFile.lastKnownDiskSignature === getDiskBaselineSignature(transformedContent)
    ) {
      return 'failed'
    }
    operation.assertAuthorityCurrent()
    const fileContext = operation.mutationContext()
    const connectionId = fileContext.connectionId
    const assertWriterCurrent = (): OpenFile => {
      operation.assertAuthorityCurrent()
      const current = liveEditorSaveWriter(
        store.getState(),
        fileId,
        recordViewIds,
        trigger,
        operation.file
      )
      if (!current) {
        throw new Error('This file is no longer open for saving.')
      }
      return current
    }
    const inChatStore = await isChatStoreFileNow(
      liveFile,
      canClientOsOpenWorkspaceFile(fileContext)
    )
    const intoChat =
      inChatStore &&
      (await savesIntoChatNow(liveFile).catch((error: unknown) => {
        noteChatFileSaveError(liveFile, error)
        throw error
      }))
    const keepsOriginal = inChatStore && !intoChat
    if (keepsOriginal && (trigger === 'autosave' || trigger === 'restart')) {
      return 'failed'
    }
    if (discarded()) {
      return nothingToWrite
    }
    // Remote host checks await; a discard during them must still prevent the write.
    const assertStillWanted = (): void => {
      assertWriterCurrent()
      if (discarded()) {
        throw new EditorSaveDiscardedError()
      }
    }
    if (hasEditorBytesDraft(fileId)) {
      return saveEditorBytesDraft(
        store.getState,
        liveFile,
        fileContext,
        trigger,
        discarded,
        assertWriterCurrent,
        keepsOriginal
          ? async (bytes) => {
              await saveChatOriginalCopy(liveFile, fileContext, bytes)
              return { ok: true }
            }
          : intoChat
            ? (bytes, sha256) =>
                writeToChatFile(liveFile, bytes, { sha256 }, trigger, assertStillWanted)
            : undefined
      )
    }
    // A copy replaces nothing of the original's, and the chat's host checks its own file.
    const precondition = inChatStore
      ? ({ kind: 'explicit-overwrite' } as const)
      : editorSavePrecondition(liveFile, trigger)
    if (precondition.kind === 'blocked') {
      setModelExternalMutation(store.getState(), fileId, 'changed')
      return 'blocked-stale'
    }
    let contentToSave = transformedContent
    if (store.getState().settings?.editorInsertFinalNewline === true && requestedFromCodeView) {
      if (discarded()) {
        return nothingToWrite
      }
      contentToSave = insertFinalNewlineBeforeSave(
        store.getState(),
        assertWriterCurrent(),
        transformedContent,
        buffered
      )
    }
    // The copy skips the disk check that catches text the editor could not decode.
    if (keepsOriginal && trigger === 'user' && contentToSave.includes('\uFFFD')) {
      return 'not-utf8'
    }
    // Stamp before writing so watcher echoes cannot reload the editor’s own save.
    recordSelfWrite(
      liveFile.filePath,
      contentToSave,
      liveFile.runtimeEnvironmentId,
      connectionId || liveFile.runtimeEnvironmentId?.trim() ? SELF_WRITE_REMOTE_TTL_MS : undefined
    )
    let writeResult: FileWriteResult
    let merged: string | undefined
    try {
      if (keepsOriginal) {
        await saveChatOriginalCopy(liveFile, fileContext, contentToSave)
        writeResult = { ok: true }
      } else if (intoChat) {
        const signature = liveFile.lastKnownDiskSignature
        const written = await writeToChatFile(
          liveFile,
          new TextEncoder().encode(contentToSave),
          signature === undefined ? undefined : { signature },
          trigger,
          assertStillWanted
        )
        writeResult = written
        merged = written.merged
      } else {
        writeResult = await writeEditorSave(
          fileContext,
          liveFile.filePath,
          contentToSave,
          access,
          precondition,
          assertStillWanted,
          editorSaveGrant(liveFile, fileContext, () => store.getState())
        )
      }
    } catch (error) {
      // Clear failed-write stamps so they cannot suppress real external changes.
      clearSelfWrite(liveFile.filePath, liveFile.runtimeEnvironmentId)
      if (error instanceof EditorSaveDiscardedError) {
        return nothingToWrite
      }
      throw error
    }
    if (!writeResult.ok) {
      clearSelfWrite(liveFile.filePath, liveFile.runtimeEnvironmentId)
      return settleRefusedEditorWrite(
        store.getState(),
        operation.file,
        recordViewIds,
        trigger,
        writeResult.diskConflict
      )
    }

    if (merged !== undefined && merged !== contentToSave) {
      const now = store.getState()
      const typedOn =
        (now.editorDrafts[fileId] ?? contentToSave) !== contentToSave ||
        hasPendingEditorBufferChange(now, fileId)
      if (typedOn) {
        // The newer text never saw the merge; the chat's host merges it in turn from what was sent.
        now.setLastKnownDiskSignature(fileId, getWrittenContentDiskSignature(contentToSave))
        return 'written'
      }
      contentToSave = merged
      recordSelfWrite(
        liveFile.filePath,
        merged,
        liveFile.runtimeEnvironmentId,
        SELF_WRITE_REMOTE_TTL_MS
      )
      now.setEditorDraft(fileId, merged)
    }
    if (writeResult.unchanged) {
      clearSelfWrite(liveFile.filePath, liveFile.runtimeEnvironmentId)
    }
    const settledViewIds = settleEditorRecordAfterWrite(
      store,
      recordViewIds,
      operation.file,
      contentToSave,
      discarded()
    )
    if (settledViewIds.length === 0) {
      return 'written'
    }
    window.dispatchEvent(
      new CustomEvent<EditorFileSavedDetail>(APIMES_STUDIO_EDITOR_FILE_SAVED_EVENT, {
        detail: {
          fileId: settledViewIds.includes(fileId) ? fileId : settledViewIds[0],
          content: contentToSave,
          recordViewIds: settledViewIds
        }
      })
    )
    return 'written'
  }

  const slots = createEditorSaveSlots(async (request) => {
    if (!('operation' in request.invocation)) {
      if (request.trigger === 'autosave') {
        return 'failed'
      }
      throw request.invocation.error
    }
    const { operation } = request.invocation
    // A queued save outlives its asking view while sibling views retain the record.
    const askedView = (): OpenFile | null =>
      liveEditorSaveWriter(
        store.getState(),
        request.fileId,
        request.viewIds,
        request.trigger,
        operation.file
      )
    const asked = askedView()
    if (asked) {
      await waitForModelBaselineRestamps(store.getState(), asked)
    }
    const view = askedView()
    if (!view) {
      return 'failed'
    }
    const viewIds = editorBufferSiblingViewIds(store.getState(), view.id)
    // Serialize edit, unstaged-diff and combined-diff writes to the same physical file.
    return withEditorFileWriteLock(
      editorPhysicalFileKey(store.getState(), view, view.filePath),
      () => writeSave(view.id, viewIds, request)
    )
  })

  const captureRequest = (
    file: OpenFile,
    fallbackContent: string,
    trigger: EditorSaveTrigger
  ): EditorSaveRequest => captureEditorSaveRequest(store, file, fallbackContent, trigger)
  const enqueueSave = (request: EditorSaveRequest): Promise<EditorSaveResult> => {
    clearScheduledAutoSave(request.recordId)
    return slots.enqueue(request.recordId, request)
  }
  const queueSave: EditorSaveQueue['queueSave'] = (file, content, trigger = 'user') =>
    enqueueSave(captureRequest(file, content, trigger))

  const settleFileSaves = async (fileId: string, flush = true): Promise<void> => {
    // Flush debounced rich-text serialization before dropping its timer.
    if (flush) {
      await flushEditorViewsForSave(store.getState, fileId)
    }
    const key = recordKeyOf(fileId)
    clearScheduledAutoSave(key)
    await slots.settle(key)
  }

  const syncAutoSave = createEditorAutoSaveScan(
    store,
    holds,
    autoSaveTimers,
    autoSaveScheduledContent,
    clearScheduledAutoSave,
    captureRequest,
    enqueueSave,
    () => disposed
  )

  const dispose = (): void => {
    disposed = true
    for (const timerId of autoSaveTimers.values()) {
      window.clearTimeout(timerId)
    }
    autoSaveTimers.clear()
    autoSaveScheduledContent.clear()
    slots.clear()
    holds.dispose()
  }

  return { queueSave, settleFileSaves, holdAutoSave: holds.hold, syncAutoSave, dispose }
}
