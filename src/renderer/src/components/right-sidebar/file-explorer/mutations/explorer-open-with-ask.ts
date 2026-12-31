import type { TreeNode } from '@/lib/files/explorer/file-explorer-types'
import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'

/** A file waiting for the user to pick what opens it. */
export type ExplorerOpenWithAsk = {
  node: TreeNode
  openWith: FileOpenWith
  preview: boolean
  anchor: HTMLElement
  /** What had focus, so backing out leaves the keyboard where it was. */
  returnFocus: HTMLElement
}

export function explorerOpenWithAsk(
  node: TreeNode,
  openWith: FileOpenWith,
  preview: boolean
): ExplorerOpenWithAsk {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  // Search results cover the tree, which keeps its own hidden row for the same file.
  const row = [...document.querySelectorAll<HTMLElement>('[data-open-with-anchor]')].find(
    (candidate) =>
      candidate.dataset.openWithAnchor === node.path &&
      getComputedStyle(candidate).visibility !== 'hidden'
  )
  const anchor = row ?? active ?? document.body
  return {
    node,
    openWith,
    preview,
    anchor,
    returnFocus: active && active !== document.body ? active : anchor
  }
}
