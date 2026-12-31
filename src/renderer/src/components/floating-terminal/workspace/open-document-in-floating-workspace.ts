import type { FileDocument } from '../../../../../shared/file-listing/file-document'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import type { EditorFilesSlice } from '@/store/slices/editor/types/editor-files-slice'
import { revealFloatingWorkspacePanel } from '@/store/workspaces/floating/floating-workspace-panel-reveal'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'

/** Open picker/shell-resolved absolute local files in the floating workspace; focused runtime routing would read the wrong machine. */
export function openDocumentInFloatingWorkspace(
  openFile: EditorFilesSlice['openFile'],
  document: Pick<FileDocument, 'filePath' | 'relativePath'>,
  options: { targetGroupId?: string; customEditor?: string } = {}
) {
  return openFile(
    {
      filePath: document.filePath,
      relativePath: document.relativePath,
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      language: detectLanguage(document.relativePath),
      mode: 'edit',
      runtimeEnvironmentId: null
    },
    {
      preview: false,
      targetGroupId: options.targetGroupId,
      ...(options.customEditor ? { customEditor: options.customEditor } : {}),
      suppressActiveRuntimeFallback: true
    }
  )
}

/** Opens files on this computer in the floating workspace and shows it. */
export async function openLocalDocuments(
  documents: readonly Pick<FileDocument, 'filePath' | 'relativePath'>[],
  onFailure?: (error: unknown) => void,
  customEditor?: string
): Promise<void> {
  const store = useAppStore.getState()
  let shown: Promise<void> | undefined
  await Promise.all(
    documents.map(async (document) => {
      let fileId: string | undefined
      // Isolate per-file failures so a multi-file selection still opens the remaining documents.
      try {
        fileId = await openDocumentInFloatingWorkspace(store.openFile, document, { customEditor })
      } catch (error) {
        onFailure?.(error)
      }
      // A canceled question or another app leaves no tab here to show.
      if (fileId) {
        await (shown ??= showFloatingWorkspace())
      }
    })
  )
}

/** Turns the floating workspace on if needed, and expands it. */
async function showFloatingWorkspace(): Promise<void> {
  const store = useAppStore.getState()
  // Enable the floating workspace before revealing files or the opened tabs remain invisible.
  if (store.settings?.floatingTerminalEnabled !== true) {
    await store.updateSettings({ floatingTerminalEnabled: true })
  }
  // Why deferred a frame: the panel only honors the toggle once the enabled flag has reached React.
  requestAnimationFrame(() => revealFloatingWorkspacePanel(useAppStore.getState()))
}
