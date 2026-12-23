import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'

export type SimpleRowSwipe = {
  onToggleRead: (item: Worktree) => void
  onTogglePin: (item: Worktree) => void
  pinned: boolean
}
