import {
  APIMES_STUDIO_EDITOR_EXTERNAL_FILE_CHANGE_EVENT,
  APIMES_STUDIO_EDITOR_QUIESCE_FILE_SAVES_EVENT,
  APIMES_STUDIO_EDITOR_SAVE_AND_CLOSE_EVENT,
  APIMES_STUDIO_EDITOR_SAVE_FILE_EVENT,
  type EditorSaveAndCloseDetail,
  type EditorSaveFileDetail,
  type EditorSaveQuiesceDetail
} from '@/lib/editor/autosave/editor-autosave'
import { editorFileHoldKey, pathMutationHoldKeys } from './editor-autosave-holds'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { flushPendingEditorBuffer } from '@/store/slices/editor/buffers/editor-pending-flush'
import { dropEditsOnClose } from '../save/flush/discard-editor-file-changes'
import {
  autosaveSubscriberInputsEqual,
  getAutosaveSubscriberInputs,
  restartSaveTargets
} from './editor-autosave-state-projections'
import { createEditorSaveQueue } from '../save/queue/editor-save-queue'
import type { AppStoreApi } from '../save/queue/editor-save-queue-contract'
import {
  EDITOR_NOT_UTF8_SAVE_MESSAGE,
  EDITOR_STALE_SAVE_MESSAGE
} from '../save/queue/editor-save-disk-precondition'
import { createEditorRestartSaveHandlers } from './editor-restart-save-handlers'
import { createEditorExternalChangeTabReset } from '../external-changes/editor-external-change-tab-reset'
import {
  EditorSaveCanceledError,
  forgetSavedChatCopy,
  showSavedChatCopy
} from '../save/originals/chat-original-copy'
import { hasEditorBytesDraft, subscribeEditorBytes } from '../save/bytes/editor-bytes-documents'
import { savesIntoChat, subscribeChatStoreFiles } from '@/lib/files/access/chat-store-file'
import { holdsChatFileAutosave } from '@/lib/files/access/chat-file-save-status'
import { registerChatFileFlush } from '@/lib/files/access/chat-file-flush'
import {
  APIMES_STUDIO_EDITOR_PREPARE_HOT_EXIT_EVENT,
  APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT
} from '../../../../../shared/editor/saving/editor-save-events'
import { APIMES_STUDIO_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT } from '../../../../../shared/app-lifecycle/shutdown/renderer-shutdown-events'
import {
  APIMES_STUDIO_APP_RESTART_ABORTED_EVENT,
  APIMES_STUDIO_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT
} from '../../../../../shared/updater/updater-renderer-events'
import { errorMessage } from '../../../../../shared/errors/error-message'

const NOT_SAVED_MESSAGE = "The file wasn't saved. Try saving again."
// Hot-exit prep clears scheduled autosaves; re-arm them when the restart or reload is abandoned.
const HOT_EXIT_ABORT_EVENTS = [
  APIMES_STUDIO_APP_RESTART_ABORTED_EVENT,
  APIMES_STUDIO_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT,
  APIMES_STUDIO_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT
]

export function attachEditorAutosaveController(store: AppStoreApi): () => void {
  const saveQueue = createEditorSaveQueue(store)
  const { queueSave, settleFileSaves, holdAutoSave, syncAutoSave } = saveQueue

  const { handleSaveDirtyFiles, handlePrepareHotExit } = createEditorRestartSaveHandlers({
    store,
    queueSave,
    settleFileSaves
  })

  const handleExternalFileChange = createEditorExternalChangeTabReset(store)

  const handleSaveAndClose = async (event: Event): Promise<void> => {
    if (!(event instanceof CustomEvent)) {
      return
    }
    const { fileId, tabId, onNotClosed, onSavedOpen }: EditorSaveAndCloseDetail = event.detail
    const file = store.getState().openFiles.find((openFile) => openFile.id === fileId)
    if (!file) {
      return
    }

    flushPendingEditorBuffer(store.getState(), file.id)
    const draft = store.getState().editorDrafts[fileId]
    // Bytes custom editors keep their edits outside editorDrafts; the queue writes those.
    if (draft !== undefined || hasEditorBytesDraft(fileId)) {
      try {
        // Close only after a written result so refusals retain the tab and edits.
        const result = await queueSave(file, draft ?? '')
        if (result !== 'written') {
          onNotClosed?.(result === 'failed' ? 'not-saved' : result)
          return
        }
      } catch (error) {
        onNotClosed?.(error instanceof EditorSaveCanceledError ? 'canceled' : 'not-saved')
        return
      }
    } else if (onSavedOpen) {
      // The unsaved text is only on the host, so the file stays dirty here; don't ask again.
      dropEditsOnClose(fileId)
    }
    if (onSavedOpen) {
      showSavedChatCopy(store.getState, file)
      onSavedOpen()
      return
    }
    forgetSavedChatCopy(fileId)
    if (tabId) {
      store.getState().closeUnifiedTab(tabId)
    } else {
      store.getState().closeFile(fileId)
    }
  }

  const handleSaveFile = async (event: Event): Promise<void> => {
    const detail = (event as CustomEvent<EditorSaveFileDetail>).detail
    if (!detail) {
      return
    }

    try {
      detail.claim()
      const file = store.getState().openFiles.find((openFile) => openFile.id === detail.fileId)
      if (!file) {
        detail.resolve()
        return
      }
      if (file.pendingOwnerMigration === true) {
        detail.reject('This file is still restoring its workspace owner. Try saving again.')
        return
      }

      flushPendingEditorBuffer(store.getState(), file.id)

      const content = store.getState().editorDrafts[file.id] ?? detail.fallbackContent
      if (content === undefined && !hasEditorBytesDraft(file.id)) {
        detail.resolve()
        return
      }

      const trigger = detail.overwrite ? 'overwrite' : detail.convertToUtf8 ? 'convert' : 'user'
      const result = await queueSave(file, content ?? '', trigger)
      if (result !== 'written') {
        detail.reject(
          result === 'blocked-stale'
            ? EDITOR_STALE_SAVE_MESSAGE
            : result === 'not-utf8'
              ? EDITOR_NOT_UTF8_SAVE_MESSAGE
              : NOT_SAVED_MESSAGE
        )
        return
      }
      showSavedChatCopy(store.getState, file)
      detail.resolve()
    } catch (error) {
      // Why pass Errors whole: a plugin's denial must reach the toast with its reason.
      detail.reject(error instanceof Error ? error : String(error))
    }
  }

  const handleQuiesce = async (event: Event): Promise<void> => {
    const detail = (event as CustomEvent<EditorSaveQuiesceDetail>).detail
    if (!detail) {
      return
    }
    detail.claim()

    let release: (() => void) | undefined
    try {
      const state = store.getState()
      let matchingFiles: OpenFile[]
      const discard = 'fileId' in detail && detail.discard === true
      if ('fileId' in detail) {
        matchingFiles = state.openFiles.filter((file) => file.id === detail.fileId)
        // Views can republish discarded text while writes drain; keep autosave held until cleanup finishes.
        if (discard) {
          release = holdAutoSave(new Set(matchingFiles.map((f) => editorFileHoldKey(state, f))))
        }
      } else {
        // Hold all workspace views during Git discard; older-host compare fallback cannot reject a write that read just before Git changed disk.
        const keys = pathMutationHoldKeys(state, detail)
        release = holdAutoSave(keys)
        matchingFiles = state.openFiles.filter((file) => keys.has(editorFileHoldKey(state, file)))
      }
      await Promise.all(matchingFiles.map((file) => settleFileSaves(file.id, !discard)))
    } catch (error) {
      // Settle failures must reject discard and release its hold rather than strand it.
      release?.()
      detail.reject?.(errorMessage(error))
      return
    }
    if (release) {
      detail.onHold?.(release)
    }
    detail.resolve()
  }

  // Store writes are frequent; scan only when autosave inputs change.
  let previousAutosaveInputs = getAutosaveSubscriberInputs(store.getState())
  const unsubscribe = store.subscribe(() => {
    const nextAutosaveInputs = getAutosaveSubscriberInputs(store.getState())
    if (autosaveSubscriberInputsEqual(previousAutosaveInputs, nextAutosaveInputs)) {
      return
    }
    previousAutosaveInputs = nextAutosaveInputs
    syncAutoSave()
  })
  syncAutoSave()
  // Edits as bytes, and what a chat's host answers, change outside the store.
  const stopChatFileFeeds = [
    subscribeEditorBytes(syncAutoSave),
    subscribeChatStoreFiles(syncAutoSave),
    registerChatFileFlush(async (inChat) => {
      const state = store.getState()
      const unsaved = restartSaveTargets(state).filter(
        (file) =>
          savesIntoChat(file) === true && !holdsChatFileAutosave(file) && inChat(file.filePath)
      )
      await Promise.allSettled(
        unsaved.map((file) => queueSave(file, state.editorDrafts[file.id] ?? '', 'autosave'))
      )
    })
  ]

  window.addEventListener(
    APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT,
    handleSaveDirtyFiles as EventListener
  )
  window.addEventListener(
    APIMES_STUDIO_EDITOR_PREPARE_HOT_EXIT_EVENT,
    handlePrepareHotExit as EventListener
  )
  for (const event of HOT_EXIT_ABORT_EVENTS) {
    window.addEventListener(event, syncAutoSave)
  }
  window.addEventListener(
    APIMES_STUDIO_EDITOR_SAVE_AND_CLOSE_EVENT,
    handleSaveAndClose as EventListener
  )
  window.addEventListener(APIMES_STUDIO_EDITOR_SAVE_FILE_EVENT, handleSaveFile as EventListener)
  window.addEventListener(
    APIMES_STUDIO_EDITOR_QUIESCE_FILE_SAVES_EVENT,
    handleQuiesce as EventListener
  )
  window.addEventListener(
    APIMES_STUDIO_EDITOR_EXTERNAL_FILE_CHANGE_EVENT,
    handleExternalFileChange as EventListener
  )

  return () => {
    unsubscribe()
    stopChatFileFeeds.forEach((stop) => stop())
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT,
      handleSaveDirtyFiles as EventListener
    )
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_PREPARE_HOT_EXIT_EVENT,
      handlePrepareHotExit as EventListener
    )
    for (const event of HOT_EXIT_ABORT_EVENTS) {
      window.removeEventListener(event, syncAutoSave)
    }
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_SAVE_AND_CLOSE_EVENT,
      handleSaveAndClose as EventListener
    )
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_SAVE_FILE_EVENT,
      handleSaveFile as EventListener
    )
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_QUIESCE_FILE_SAVES_EVENT,
      handleQuiesce as EventListener
    )
    window.removeEventListener(
      APIMES_STUDIO_EDITOR_EXTERNAL_FILE_CHANGE_EVENT,
      handleExternalFileChange as EventListener
    )
    saveQueue.dispose()
  }
}
