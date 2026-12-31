import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { AppState } from '@/store/types'
import { makePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import { parseWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'

export function buildPaneIdentityEnv(
  state: AppState,
  worktreeId: string,
  tabId: string,
  leafId: string
): Record<string, string> {
  const parsed = parseWorkspaceKey(worktreeId)
  const folderWorkspace =
    parsed?.type === 'folder'
      ? selectFolderWorkspaces(state).find((workspace) => workspace.id === parsed.folderWorkspaceId)
      : null
  return {
    APIMES_STUDIO_WORKSPACE_ID: worktreeId,
    ...(folderWorkspace
      ? {
          APIMES_STUDIO_PROJECT_GROUP_ID: folderWorkspace.projectGroupId,
          APIMES_STUDIO_WORKSPACE_ROOT: folderWorkspace.folderPath
        }
      : {}),
    APIMES_STUDIO_PANE_KEY: makePaneKey(tabId, leafId),
    APIMES_STUDIO_TAB_ID: tabId,
    APIMES_STUDIO_WORKTREE_ID: worktreeId
  }
}
