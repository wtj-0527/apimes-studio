import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { TreeNode } from '@/lib/files/explorer/file-explorer-types'
import type { FileExplorerOperationRoute } from '@/lib/files/explorer/file-explorer-operation-owner'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { openRuntimeFileWithDefaultApp } from '@/runtime/files/reads/runtime-file-default-app-open'

const REPEAT_CLICK_MS = 1000
let last = { key: '', at: -Infinity }

/** Opens a listed file in this computer's default app; one on another host is downloaded first. */
export async function openExplorerFileWithDefaultApp(
  node: TreeNode,
  worktreeId: string,
  route: FileExplorerOperationRoute
): Promise<void> {
  // Why: a double click arrives as up to three opens, and some apps start once for each.
  const key = `${worktreeId}\n${node.path}`
  const now = performance.now()
  if (last.key === key && now - last.at < REPEAT_CLICK_MS) {
    return
  }
  last = { key, at: now }
  const failed = translate(
    'auto.components.editor.BinaryFileDefaultAppButton.openFailed',
    'No app on this computer opened this file.'
  )
  try {
    const opened = await openRuntimeFileWithDefaultApp({
      target: route.target,
      connectionId: route.connectionId,
      filePath: node.path,
      relativePath: node.relativePath,
      worktreeId
    })
    if (!opened) {
      toast.error(failed)
    }
  } catch (error) {
    toast.error(extractIpcErrorMessage(error, failed))
  }
}
