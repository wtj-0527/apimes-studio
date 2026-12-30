import { useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP
} from '#shared/plugins/contributions/plugin-file-open-choice'
import {
  currentFileOpenWith,
  fileOpenTarget,
  isOfficeFile,
  loadFileOpenWith,
  offersOpenWith,
  rememberFileOpenChoice,
  type FileOpenWith
} from '@/store/plugins/file-editors/file-open-with'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import { forgetSavedBotFile, startBotFileDownload } from './bot-file-download-store'
import { openSavedBotFile } from './saved-bot-file-open'
import type { ChatFileOpenWith } from './chat-file-card-menu'

export type BotFileOpenAsk = { openWith: FileOpenWith; button: HTMLElement }

/** Opens a card's file with the plugin, preview or app its format uses, asking when several could. */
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
  const [ask, setAsk] = useState<BotFileOpenAsk | null>(null)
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

  const openInEditor = async (picked?: { openWith: FileOpenWith; choice: string }) => {
    const file = await localFile()
    if (!file) {
      return
    }
    if (picked) {
      await rememberFileOpenChoice(picked.openWith, picked.choice, file)
    }
    editor?.openClientFile(file)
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
    } else if (next === null) {
      await openUnclaimed()
    } else if (next.with === OPEN_WITH_DEFAULT_APP) {
      await openOutside()
    } else if (next.with === OPEN_WITH_BUILT_IN) {
      await openUnclaimed()
    } else {
      await openInEditor()
    }
  }

  const pick = async (openWith: FileOpenWith, choice: string): Promise<void> => {
    setAsk(null)
    setNeedsPlugin(false)
    if (choice !== OPEN_WITH_DEFAULT_APP && choice !== OPEN_WITH_BUILT_IN) {
      await openInEditor({ openWith, choice })
      return
    }
    await rememberFileOpenChoice(openWith, choice)
    await (choice === OPEN_WITH_DEFAULT_APP ? openOutside() : openUnclaimed())
  }

  const openWithMenu = (): ChatFileOpenWith | null => {
    if (!editor || isWebClientLocation()) {
      return null
    }
    const openWith = currentFileOpenWith(path, readOnly())
    return offersOpenWith(openWith)
      ? { openWith, pick: (choice) => void pick(openWith, choice) }
      : null
  }

  return {
    /** Whether a plugin or the default app takes a file the chat otherwise opens as text. */
    opensElsewhere: () => {
      const menu = openWithMenu()
      return menu !== null && menu.openWith.choice !== OPEN_WITH_BUILT_IN
    },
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
