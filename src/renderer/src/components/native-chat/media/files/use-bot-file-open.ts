import { useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP
} from '#shared/plugins/contributions/plugin-file-open-choice'
import {
  currentFileOpenWith,
  fileOpenTarget,
  loadFileOpenWith,
  offersOpenWith,
  tabPickFor,
  type FileOpenWith
} from '@/store/plugins/file-editors/file-open-with'
import { isOfficeFile } from '@/store/plugins/file-editors/built-in-file-view'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import { forgetSavedBotFile, startBotFileDownload } from './bot-file-download-store'
import { openSavedBotFile } from './saved-bot-file-open'
import type { ChatFileOpenWith } from './chat-file-card-menu'

/** Opens a card's file with the plugin, preview or app its format uses, asking each time several plugins could. */
export function useBotFileOpen({
  path,
  target,
  savedPath,
  showPreview
}: {
  path: string
  target: RuntimeClientTarget | null
  savedPath: string | null
  /** Null for a file the chat cannot preview. */
  showPreview: (() => void) | null
}) {
  const editor = useNativeChatFileOpen()
  const [ask, setAsk] = useState<{ openWith: FileOpenWith; button: HTMLElement } | null>(null)
  /** An Office file no plugin opened; `BotFileNoPluginNote` says why, while that is still so. */
  const [needsPlugin, setNeedsPlugin] = useState(false)
  const readOnly = (): boolean => editor?.clientFileReadOnly() ?? false

  // Only this computer's apps can show it, so it is saved here first.
  const openOutside = async (): Promise<void> => {
    const copy = savedPath ?? (await startBotFileDownload(path, target))
    if (copy) {
      await openSavedBotFile({ path, target, savedPath: copy })
    }
  }

  /** The file on this computer: the saved copy while it is there, else the original or a new copy. */
  const localFile = async (): Promise<string | null> => {
    if (savedPath) {
      if (await window.api.shell.pathExists(savedPath).catch(() => true)) {
        return savedPath
      }
      forgetSavedBotFile(path, target, savedPath)
    }
    return target?.kind === 'environment' ? startBotFileDownload(path, target) : path
  }

  const openInEditor = async (customEditor?: string): Promise<void> => {
    const file = await localFile()
    if (file) {
      editor?.openClientFile(file, customEditor)
    }
  }

  const openUnclaimed = async (): Promise<void> => {
    if (showPreview) {
      showPreview()
    } else if (isOfficeFile(path) && editor) {
      setNeedsPlugin(true)
    } else {
      await openOutside()
    }
  }

  const open = async (button: HTMLElement): Promise<void> => {
    setNeedsPlugin(false)
    if (!editor || isWebClientLocation()) {
      await openUnclaimed()
      return
    }
    let openWith: FileOpenWith
    try {
      openWith = await loadFileOpenWith(path, readOnly())
    } catch {
      await openUnclaimed()
      return
    }
    const next = fileOpenTarget(openWith)
    if (next === 'ask') {
      setAsk({ openWith, button })
    } else if (next === null || next === OPEN_WITH_BUILT_IN) {
      await openUnclaimed()
    } else {
      await openInEditor(tabPickFor(next.editor))
    }
  }

  const pick = async (choice: string): Promise<void> => {
    setAsk(null)
    setNeedsPlugin(false)
    if (choice === OPEN_WITH_DEFAULT_APP) {
      await openOutside()
    } else if (choice === OPEN_WITH_BUILT_IN) {
      await openUnclaimed()
    } else {
      await openInEditor(choice)
    }
  }

  const openWithMenu = (): ChatFileOpenWith | null => {
    if (!editor || isWebClientLocation()) {
      return null
    }
    const openWith = currentFileOpenWith(path, readOnly())
    return offersOpenWith(openWith) ? { openWith, pick: (choice) => void pick(choice) } : null
  }

  return {
    /** Whether a plugin takes a file the chat otherwise opens as text. */
    opensElsewhere: () => openWithMenu() !== null,
    /** Whether this chat can open the file in an editor tab at all. */
    hasEditor: editor !== undefined,
    ask,
    closeAsk: () => setAsk(null),
    needsPlugin,
    readOnly,
    open,
    openInEditor,
    openOutside,
    openWithMenu,
    pick
  }
}
