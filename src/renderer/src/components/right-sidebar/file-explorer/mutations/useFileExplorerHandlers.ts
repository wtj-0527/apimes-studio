import { fileExplorerOwnerReadOnly } from '@/lib/files/explorer/file-explorer-types'
import { useCallback, useRef, useState, type ComponentProps } from 'react'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { toast } from 'sonner'
import type { TreeNode } from '@/lib/files/explorer/file-explorer-types'
import { translate } from '@/i18n/i18n'
import {
  getFileExplorerOwnerUnresolvedMessage,
  requireMatchingFileExplorerOperationRoute
} from '@/lib/files/explorer/file-explorer-operation-owner'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  currentFileOpenWith,
  fileOpenTarget,
  loadFileOpenWith,
  pluginListPending,
  tabPickFor,
  type FileOpenWith
} from '@/store/plugins/file-editors/file-open-with'
import type { OpenWithMenu } from '@/components/file-actions/open-with/OpenWithMenu'
import { OPEN_WITH_DEFAULT_APP } from '#shared/plugins/contributions/plugin-file-open-choice'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { openExplorerFileWithDefaultApp } from './open-explorer-file-default-app'
import { explorerOpenWithAsk, type ExplorerOpenWithAsk } from './explorer-open-with-ask'
import { fileExplorerNodeTabRelativePath } from '../tree/file-explorer-directory-listing'

type UseFileExplorerHandlersParams = {
  activeWorktreeId: string | null
  runtimeEnvironmentId?: string | null
  openFile: (
    params: {
      filePath: string
      relativePath: string
      worktreeId: string
      language: string
      mode: 'edit'
      runtimeEnvironmentId?: string | null
      readOnly?: boolean
    },
    options?: {
      preview?: boolean
      suppressActiveRuntimeFallback?: boolean
      focusEditor?: boolean
      customEditor?: string
      askOpenWith?: boolean
    }
  ) => string | Promise<string | undefined>
  makePreviewFilePermanent: (fileId: string) => void
  toggleDir: (worktreeId: string, dirPath: string) => void
  canToggleDirectories?: boolean
  loadDir: (
    dirPath: string,
    depth: number,
    options?: { force?: boolean; failOnError?: boolean; wakeWslDistro?: boolean }
  ) => Promise<boolean>
  statPath: (path: string) => Promise<{ isDirectory: boolean; escapesWorktree?: boolean }>
  markPathAsDirectory: (path: string) => void
  setSelectedPath: (path: string) => void
}

type UseFileExplorerHandlersReturn = {
  /** `openWith` opens the file with that pick; otherwise several plugins are asked between. */
  handleClick: (node: TreeNode, openWith?: string) => void
  handleDoubleClick: (node: TreeNode) => void
  /** The "Open with" menu to show, while a file waits for a pick. */
  openWithMenu: ComponentProps<typeof OpenWithMenu> | null
}

export async function activateFileExplorerNode(args: {
  node: TreeNode
  activeWorktreeId: string | null
  runtimeEnvironmentId?: string | null
  openFile: UseFileExplorerHandlersParams['openFile']
  toggleDir: (worktreeId: string, dirPath: string) => void
  canToggleDirectories?: boolean
  loadDir: UseFileExplorerHandlersParams['loadDir']
  statPath: UseFileExplorerHandlersParams['statPath']
  markPathAsDirectory: (path: string) => void
  setSelectedPath: (path: string) => void
  preview?: boolean
  /** An editor key, `source` or `system` the user picked for this open. */
  openWith?: string
  ask: (openWith: FileOpenWith) => void
}): Promise<void> {
  const {
    node,
    activeWorktreeId,
    openFile,
    toggleDir,
    canToggleDirectories = true,
    loadDir,
    statPath,
    markPathAsDirectory,
    setSelectedPath
  } = args
  if (!activeWorktreeId) {
    return
  }
  setSelectedPath(node.path)
  if (node.isDirectory) {
    if (!canToggleDirectories) {
      return
    }
    toggleDir(activeWorktreeId, node.path)
    return
  }
  let escapesWorktree = false
  if (node.isSymlink) {
    // Resolve symlinks only on explicit activation because targets may be protected by macOS TCC.
    let target: { isDirectory: boolean; escapesWorktree?: boolean } | null = null
    try {
      target = await statPath(node.path)
    } catch {
      // Let the editor report unresolved target errors instead of dead-ending the click.
    }
    escapesWorktree = target?.escapesWorktree === true
    if (target?.isDirectory) {
      if (args.preview === false) {
        return
      }
      // A user's expand may start a stopped WSL distro.
      const loadedAsDirectory = await loadDir(node.path, node.depth, {
        force: true,
        failOnError: true,
        wakeWslDistro: true
      })
      if (loadedAsDirectory) {
        markPathAsDirectory(node.path)
        if (canToggleDirectories) {
          toggleDir(activeWorktreeId, node.path)
        }
      } else {
        toast.error(
          translate(
            'auto.components.right.sidebar.useFileExplorerHandlers.32cd9fd991',
            'Cannot open symlink target'
          )
        )
      }
      return
    }
  }
  let customEditor = args.openWith
  if (customEditor === undefined && !isWebClientLocation()) {
    const readOnly = fileExplorerOwnerReadOnly(node.operationOwner)
    const openWith = pluginListPending()
      ? await loadFileOpenWith(node.path, readOnly).catch(() => null)
      : currentFileOpenWith(node.path, readOnly)
    const target = openWith && fileOpenTarget(openWith)
    if (openWith && target === 'ask') {
      args.ask(openWith)
      return
    }
    customEditor = target && typeof target === 'object' ? tabPickFor(target.editor) : undefined
  }
  let fileRuntimeEnvironmentId: string | null
  try {
    const route = requireMatchingFileExplorerOperationRoute(activeWorktreeId, node.operationOwner)
    if (customEditor === OPEN_WITH_DEFAULT_APP) {
      void openExplorerFileWithDefaultApp(node, activeWorktreeId, route)
      return
    }
    fileRuntimeEnvironmentId = runtimeTargetEnvironmentId(route.target)
  } catch {
    toast.error(getFileExplorerOwnerUnresolvedMessage())
    return
  }
  openFile(
    {
      filePath: node.path,
      // Outside-project links use user-named absolute paths so reopening after restart preserves authorization.
      relativePath: escapesWorktree ? node.path : fileExplorerNodeTabRelativePath(node),
      worktreeId: activeWorktreeId,
      runtimeEnvironmentId: fileRuntimeEnvironmentId ?? undefined,
      ...(fileExplorerOwnerReadOnly(node.operationOwner) ? { readOnly: true } : {}),
      language: detectLanguage(node.name),
      mode: 'edit'
    },
    {
      // Asked above, in the row's own menu.
      askOpenWith: false,
      preview: args.preview ?? true,
      // Hand focus to the editor even if rich-editor mounting finishes after the row takes browser focus.
      focusEditor: true,
      // Suppress runtime fallback for explicit local opens.
      suppressActiveRuntimeFallback: fileRuntimeEnvironmentId === null,
      ...(customEditor === undefined ? {} : { customEditor })
    }
  )
}

export function useFileExplorerHandlers({
  activeWorktreeId,
  runtimeEnvironmentId,
  openFile,
  makePreviewFilePermanent,
  toggleDir,
  canToggleDirectories = true,
  loadDir,
  statPath,
  markPathAsDirectory,
  setSelectedPath
}: UseFileExplorerHandlersParams): UseFileExplorerHandlersReturn {
  const lastClick = useRef<{
    worktreeId: string | null
    path: string
    fileId?: string
  } | null>(null)
  const [ask, setAsk] = useState<ExplorerOpenWithAsk | null>(null)
  const keepsFocus = useRef(false)
  const openNode = useCallback(
    (node: TreeNode, preview: boolean, openWith?: string) => {
      const click: NonNullable<typeof lastClick.current> = {
        worktreeId: activeWorktreeId,
        path: node.path
      }
      if (preview) {
        lastClick.current = click
      }
      void activateFileExplorerNode({
        node,
        activeWorktreeId,
        runtimeEnvironmentId,
        openFile: (file, options) => {
          const opened = openFile(file, options)
          if (typeof opened === 'string') {
            click.fileId = opened
          } else if (preview) {
            void opened.then((fileId) => {
              click.fileId = fileId
            })
          }
          return opened
        },
        toggleDir,
        canToggleDirectories,
        loadDir,
        statPath,
        markPathAsDirectory,
        setSelectedPath,
        preview,
        openWith,
        ask: (choices) => {
          keepsFocus.current = false
          setAsk(explorerOpenWithAsk(node, choices, preview))
        }
      })
    },
    [
      activeWorktreeId,
      runtimeEnvironmentId,
      canToggleDirectories,
      loadDir,
      markPathAsDirectory,
      openFile,
      statPath,
      toggleDir,
      setSelectedPath
    ]
  )

  const handleClick = useCallback(
    (node: TreeNode, openWith?: string) => openNode(node, true, openWith),
    [openNode]
  )
  const handleDoubleClick = useCallback(
    (node: TreeNode) => {
      if (!activeWorktreeId || node.isDirectory) {
        return
      }
      const click = lastClick.current
      if (click?.worktreeId === activeWorktreeId && click.path === node.path && click.fileId) {
        makePreviewFilePermanent(click.fileId)
      } else {
        openNode(node, false)
      }
    },
    [activeWorktreeId, makePreviewFilePermanent, openNode]
  )

  const openWithMenu = ask && {
    openWith: ask.openWith,
    anchor: ask.anchor,
    onPick: (choice: string) => {
      // The editor takes focus for a tab; the default app leaves it in the list.
      keepsFocus.current = choice !== OPEN_WITH_DEFAULT_APP
      setAsk(null)
      openNode(ask.node, ask.preview, choice)
    },
    onClose: () => setAsk(null),
    onDoubleClick: () => setAsk({ ...ask, preview: false }),
    restoreFocus: () => {
      if (!keepsFocus.current) {
        const { returnFocus, anchor } = ask
        ;(returnFocus.isConnected ? returnFocus : anchor).focus({ preventScroll: true })
      }
    }
  }
  return { handleClick, handleDoubleClick, openWithMenu }
}
