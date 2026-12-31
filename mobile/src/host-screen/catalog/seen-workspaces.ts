import type { QueryClient } from '@tanstack/react-query'
import type { FormerWorkspace } from '../../drafts/lost-drafts'
import { routeExecutionHostOf } from '../../worktree/row-presentation/host-list-highlight'
import {
  cachedHostWorktrees,
  HOME_WORKTREE_COUNTS_FAMILY,
  hostWorktreeCatalogQuery
} from './host-list-queries'

/** The workspaces this phone last saw on a host, in an order their activity doesn't change. */
export function seenWorkspaces(queryClient: QueryClient, hostId: string): FormerWorkspace[] {
  return (cachedHostWorktrees(queryClient, hostId) ?? [])
    .map((row) => ({
      id: row.worktreeId,
      name: row.displayName || row.branch || undefined,
      executionHost: routeExecutionHostOf(row.hostId)
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function subscribeSeenWorkspaces(
  queryClient: QueryClient,
  onChange: () => void
): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    const isRead = event.type === 'updated' && event.action.type === 'success'
    if (
      isRead &&
      (event.query.queryKey.includes(HOME_WORKTREE_COUNTS_FAMILY) ||
        event.query.queryKey.includes(hostWorktreeCatalogQuery.family))
    ) {
      onChange()
    }
  })
}
