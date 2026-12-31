import React, { useContext, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { getConnectionIdForFile } from '@/lib/workspace/ownership/connection-context'
import { editorTabFileAccess } from '@/lib/files/access/local-file-access'
import { readEditorRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { getRuntimeTargetForFileOwner } from '@/lib/files/access/file-owner-runtime-target'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { savesIntoChat } from '@/lib/files/access/chat-store-file'
import { ExternalFileChangeCompareDialog } from './ExternalFileChangeCompareDialog'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { trackExternalChangeConflictAction } from './editor-external-change-telemetry'
import {
  attemptEditorFileSave,
  confirmEditorUtf8Conversion
} from '../save/commands/editor-file-save-attempt'
import {
  ConfirmationDialogContext,
  type ConfirmationDialogContextValue
} from '@/lib/confirmation/confirmation-dialog-context'
import {
  editorModelDraftHolder,
  editorModelSiblingTabs,
  isEditorBaselineRestampSuperseded,
  isEditorModelDirty,
  setEditorDiskBaseline,
  trackEditorBaselineRestamp
} from '../save/queue/editor-save-disk-precondition'
import { setModelExternalMutation } from '../save/queue/editor-save-rebaseline'
import { notifyEditorFileCacheStale } from '@/lib/editor/autosave/editor-autosave'
import { EXTERNAL_CHANGE_BANNER_FILE_ATTR } from './reload-from-disk/editor-reload-from-disk-feedback'
import { EditorNoticeBar } from './EditorNoticeBar'

// External writes preserve unsaved drafts and mark a conflict; expose recovery before a later save can overwrite the newer disk content.

const RELOAD_UNDO_TOAST_DURATION_MS = 8_000

export function reloadTabContentFromDisk(
  file: OpenFile,
  reloadContent: (file: OpenFile) => void,
  /** The replaced text is safe elsewhere, so nothing here offers it back. */
  draftKept = false
): void {
  const state = useAppStore.getState()
  const liveTab = state.openFiles.find((openFile) => openFile.id === file.id)
  // A clean tab may share a model whose unsaved draft belongs to a sibling.
  const holder = liveTab ? editorModelDraftHolder(state, liveTab) : undefined
  const discardedDraft = state.editorDrafts[holder?.id ?? file.id]
  const discardedDiskSignature = liveTab?.lastKnownDiskSignature
  // Clear every model sibling’s draft before reload because drafts shadow loaded content.
  const siblings = liveTab ? editorModelSiblingTabs(state, liveTab) : [file]
  for (const tab of siblings) {
    state.clearEditorDraft(tab.id)
    state.markFileDirty(tab.id, false)
    state.setExternalMutation(tab.id, null)
    reloadContent(tab)
  }
  if (discardedDraft === undefined || draftKept) {
    return
  }
  // Diff reloads destroy model undo history; retain recovery in this toast.
  toast(
    translate('auto.components.editor.ExternalFileChangeBanner.5c02de9b31', 'Reloaded from disk'),
    {
      description: file.relativePath,
      duration: RELOAD_UNDO_TOAST_DURATION_MS,
      action: {
        label: translate('auto.components.editor.ExternalFileChangeBanner.d1e830fa22', 'Undo'),
        onClick: () => {
          const current = useAppStore.getState()
          const liveFile = current.openFiles.find((openFile) => openFile.id === file.id)
          // Undo only for live, clean model siblings, including tabs added since reload. isDirty proves newer work; content sync also populates drafts for clean tabs.
          const modelTabs = liveFile ? editorModelSiblingTabs(current, liveFile) : []
          if (!liveFile || modelTabs.some((tab) => tab.isDirty)) {
            return
          }
          // Tabs that left the model now own independent text and must remain untouched.
          const liveSiblings = modelTabs.filter((tab) =>
            siblings.some((reloaded) => reloaded.id === tab.id)
          )
          if (discardedDiskSignature !== undefined) {
            // Restore the old disk signature so restart scans preserve the conflict alongside the recovered draft.
            setEditorDiskBaseline(current, file.id, discardedDiskSignature)
          }
          for (const tab of liveSiblings) {
            current.setEditorDraft(tab.id, discardedDraft)
            current.markFileDirty(tab.id, true)
            // Restored edits still differ from disk, so restore the conflict and autosave suspension too.
            current.setExternalMutation(tab.id, 'changed')
          }
          trackExternalChangeConflictAction(file, 'undo_reload')
        }
      }
    }
  )
}

export function keepTabEditsOverExternalChange(file: OpenFile): void {
  const state = useAppStore.getState()
  // Clear model-wide or siblings would retain banners and suspended autosave when the read fails.
  setModelExternalMutation(state, file.id, null)
  // Advance the disk baseline so dismissal survives restart; a failed read safely leaves the banner eligible to return.
  const target = getRuntimeTargetForFileOwner(state, file.worktreeId, file.runtimeEnvironmentId)
  if (!target) {
    return
  }
  // Track the read so an immediate save compares against the disk the user chose to overwrite.
  const restamp = readEditorRuntimeFileContent({
    target,
    filePath: file.filePath,
    relativePath: file.relativePath,
    worktreeId: file.worktreeId,
    connectionId: getConnectionIdForFile(file.worktreeId, file.filePath) ?? undefined,
    expectedExternalSshTargetId: file.externalSshTargetId,
    access: editorTabFileAccess(state, file),
    terminalArtifactGrantId: file.terminalArtifactGrantId,
    notebookLimit: true
  }).then((result) => {
    if (result.isBinary) {
      return
    }
    const current = useAppStore.getState()
    const liveFile = current.openFiles.find((openFile) => openFile.id === file.id)
    // Only stamp if dismissal still stands; newer conflicts and completed saves own the baseline.
    if (
      !liveFile ||
      liveFile.externalMutation === 'changed' ||
      isEditorBaselineRestampSuperseded(file.id)
    ) {
      return
    }
    // Move the shared model baseline once for all sibling views.
    const moved = setEditorDiskBaseline(current, file.id, getDiskBaselineSignature(result.content))
    // Dirty siblings share the kept text; revealing them must not reload disk.
    const modelDirty = isEditorModelDirty(current, liveFile)
    for (const tab of moved) {
      current.setExternalMutation(tab.id, null)
      if (!modelDirty && current.editorDrafts[tab.id] === undefined) {
        notifyEditorFileCacheStale(tab.id)
      }
    }
  })
  trackEditorBaselineRestamp(file.id, restamp)
}

/** The banner's Overwrite: the one explicit consent to replace the newer disk content. */
export function overwriteDiskWithTabEdits(
  file: OpenFile,
  confirm: ConfirmationDialogContextValue | null
): Promise<boolean> {
  const state = useAppStore.getState()
  const live = state.openFiles.find((openFile) => openFile.id === file.id)
  // Find the model’s draft holder, which may be another tab; without one there is nothing to overwrite.
  const holder = live ? editorModelDraftHolder(state, live) : undefined
  return holder
    ? attemptEditorFileSave(
        { fileId: holder.id, overwrite: true },
        confirm ? () => confirmEditorUtf8Conversion(confirm, file.filePath) : undefined
      )
    : Promise.resolve(false)
}

export function ExternalFileChangeBanner(props: ExternalFileChangeBannerProps) {
  // Its own notice says when both sides changed; any other change merges as it saves.
  return savesIntoChat(props.file) ? null : <DiskChangeBanner {...props} />
}

type ExternalFileChangeBannerProps = {
  file: OpenFile
  /** The tab's live buffer (draft if dirty) — what "Keep My Edits" keeps. */
  currentContent: string
  /** Refetch file content for edit tabs or diff content for unstaged tabs. */
  reloadContent: (file: OpenFile) => void
  /** A binary custom editor's tab: its edits can't be compared or kept as text. */
  binary?: boolean
  /** Read-only diff surfaces (such as unstaged symlinks) must not overwrite or keep drafts over disk. */
  readOnly?: boolean
}

function DiskChangeBanner({
  file,
  currentContent,
  reloadContent,
  binary = false,
  readOnly = false
}: ExternalFileChangeBannerProps): React.JSX.Element {
  const t = useTranslate()
  const confirm = useContext(ConfirmationDialogContext)
  const [compareOpen, setCompareOpen] = useState(false)
  // A sibling of this code model may own its unsaved text.
  const isModelDirty = useAppStore((state) => {
    const live = state.openFiles.find((openFile) => openFile.id === file.id)
    return live ? isEditorModelDirty(state, live) : file.isDirty
  })
  const modelDraft = useAppStore((state) => {
    const live = state.openFiles.find((openFile) => openFile.id === file.id)
    const holder = live ? editorModelDraftHolder(state, live) : undefined
    return holder ? state.editorDrafts[holder.id] : undefined
  })

  const handleReload = (): void => {
    trackExternalChangeConflictAction(file, 'reload')
    reloadTabContentFromDisk(file, reloadContent)
  }
  const handleKeepEdits = (): void => {
    trackExternalChangeConflictAction(file, 'keep')
    keepTabEditsOverExternalChange(file)
  }
  const handleOverwrite = (): void => {
    void (binary
      ? attemptEditorFileSave({ fileId: file.id, overwrite: true })
      : overwriteDiskWithTabEdits(file, confirm))
  }
  const handleCompare = (): void => {
    trackExternalChangeConflictAction(file, 'compare')
    setCompareOpen(true)
  }

  return (
    // Focus target for Reload from Disk when this conflict is already showing; never a button.
    <div
      tabIndex={-1}
      {...{ [EXTERNAL_CHANGE_BANNER_FILE_ATTR]: file.id }}
      className="outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {/* Announce asynchronous external-write conflicts to screen readers. */}
      <EditorNoticeBar
        role="alert"
        message={t(
          'auto.components.editor.ExternalFileChangeBanner.7c41e90d12',
          'This file changed on disk while you have unsaved edits. Overwrite replaces the newer disk content.'
        )}
        actions={
          <>
            {binary || readOnly ? null : (
              <Button type="button" size="xs" variant="outline" onClick={handleCompare}>
                {t('auto.components.editor.ExternalFileChangeBanner.90b2ce7d43', 'Compare')}
              </Button>
            )}
            <Button type="button" size="xs" variant="outline" onClick={handleReload}>
              {t('auto.components.editor.ExternalFileChangeBanner.3fa2b8d417', 'Reload from Disk')}
            </Button>
            {/* Only unsaved model edits on writable surfaces can overwrite newer disk content. */}
            {!readOnly && (binary ? file.isDirty : isModelDirty) && (
              <Button type="button" size="xs" variant="outline" onClick={handleOverwrite}>
                {t('auto.components.editor.ExternalFileChangeBanner.overwrite', 'Overwrite')}
              </Button>
            )}
            {binary || readOnly ? null : (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={handleKeepEdits}
                title={t(
                  'auto.components.editor.ExternalFileChangeBanner.keepHint',
                  'Keeps your version. Your next save replaces the version on disk.'
                )}
              >
                {t('auto.components.editor.ExternalFileChangeBanner.a95d02c644', 'Keep My Edits')}
              </Button>
            )}
          </>
        }
      >
        {compareOpen && (
          <ExternalFileChangeCompareDialog
            file={file}
            currentContent={modelDraft ?? currentContent}
            open={compareOpen}
            onOpenChange={setCompareOpen}
            onReload={handleReload}
            onKeepEdits={handleKeepEdits}
          />
        )}
      </EditorNoticeBar>
    </div>
  )
}
