import { openDocPreviewExternally } from '@/components/browser-pane/workspace-doc/doc-preview-document-actions'
import { openRuntimeFileWithDefaultApp } from '@/runtime/files/reads/runtime-file-default-app-open'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

/** Opens a file in this computer's app for it instead of a tab; a remote one is downloaded first. */
export function openTabFileWithDefaultApp(
  file: Pick<
    OpenFile,
    'filePath' | 'relativePath' | 'worktreeId' | 'runtimeEnvironmentId' | 'externalSshTargetId'
  >
): void {
  if (file.worktreeId !== FLOATING_TERMINAL_WORKTREE_ID || file.runtimeEnvironmentId) {
    openDocPreviewExternally({
      filePath: file.filePath,
      relativePath: file.relativePath,
      worktreeId: file.worktreeId,
      runtimeEnvironmentId: file.runtimeEnvironmentId ?? null,
      externalSshTargetId: file.externalSshTargetId ?? null
    })
    return
  }
  void openRuntimeFileWithDefaultApp({
    target: { kind: 'local' },
    filePath: file.filePath,
    relativePath: file.relativePath,
    worktreeId: file.worktreeId
  })
    .catch(() => false)
    .then((opened) => {
      if (!opened) {
        toast.error(
          translate(
            'auto.components.editor.BinaryFileDefaultAppButton.openFailed',
            'No app on this computer opened this file.'
          )
        )
      }
    })
}
