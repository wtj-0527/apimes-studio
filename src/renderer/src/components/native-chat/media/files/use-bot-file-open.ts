import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import { openLocalDocuments } from '@/components/floating-terminal/workspace/open-document-in-floating-workspace'
import {
  chatFileRefusal,
  savesIntoChat,
  savesIntoChatNow
} from '@/lib/files/access/chat-store-file'
import {
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP
} from '#shared/plugins/contributions/plugin-file-open-choice'
import {
  currentFileOpenWith,
  fileOpenTarget,
  loadFileOpenWith,
  tabPickFor,
  type FileOpenWith
} from '@/store/plugins/file-editors/file-open-with'
import { isOfficeFile, opensAsText } from '@/store/plugins/file-editors/built-in-file-view'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import { forgetSavedBotFile, startBotFileDownload } from './bot-file-download-store'
import { openSavedBotFile } from './saved-bot-file-open'
import type { ChatFileOpenWith } from './chat-file-card-menu'
import { chatFileNoOriginalWords } from './versions/chat-file-no-original'

// A computer that is away must not hold the file back: it is then shown, not edited.
const EDITS_ANSWER_MS = 3_000

/** Opens a card's file with the plugin, editor, preview or app its format uses, asking each time
 *  several plugins could. An editor gets the chat's own file, so its edits go back into the chat. */
export function useBotFileOpen({
  path,
  target,
  revision,
  savedPath,
  showPreview
}: {
  path: string
  target: RuntimeClientTarget | null
  revision: number
  /** The copy on this computer, once it holds the newest version. */
  savedPath: string | null
  /** Null for a file the chat cannot preview. */
  showPreview: (() => void) | null
}) {
  const t = useTranslate()
  const editor = useNativeChatFileOpen()
  const [ask, setAsk] = useState<{ openWith: FileOpenWith; button: HTMLElement } | null>(null)
  /** An Office file no plugin opened; `BotFileNoPluginNote` says why, while that is still so. */
  const [needsPlugin, setNeedsPlugin] = useState(false)
  const file = {
    filePath: path,
    runtimeEnvironmentId: target?.kind === 'environment' ? target.environmentId : null
  }
  const readOnly = (): boolean => savesIntoChat(file) !== true && target?.kind === 'environment'
  /** Asks a file's own computer the first time, so that open can already edit it. */
  const learnReadOnly = async (): Promise<void> => {
    if (target?.kind === 'environment' && opensAsText(path) && savesIntoChat(file) === null) {
      await waitForPromiseWithSignal(
        savesIntoChatNow(file),
        AbortSignal.timeout(EDITS_ANSWER_MS)
      ).catch(() => false)
    }
  }
  const saveCopy = (): Promise<string | null> =>
    startBotFileDownload(path, target, { toDownloads: true, revision })

  /** The saved copy while it is still there, else a new one. */
  const localCopy = async (): Promise<string | null> => {
    if (savedPath) {
      if (await window.api.shell.pathExists(savedPath).catch(() => true)) {
        return savedPath
      }
      forgetSavedBotFile(path, target, savedPath)
    }
    return saveCopy()
  }

  // Only this computer's apps can show it, so it is saved here first.
  const openOutside = async (): Promise<void> => {
    const copy = savedPath ?? (await saveCopy())
    if (copy) {
      await openSavedBotFile({ path, target, savedPath: copy })
    }
  }

  const openInEditor = async (customEditor?: string): Promise<void> => {
    if (!editor) {
      return
    }
    if (target?.kind !== 'environment') {
      // A tab beside a chat on another computer would be read-only.
      await (editor.clientFileReadOnly()
        ? openLocalDocuments([{ filePath: path, relativePath: path }], undefined, customEditor)
        : editor.openClientFile(path, customEditor))
      return
    }
    if (await savesIntoChatNow(file).catch(() => false)) {
      editor.openChatFile(path, customEditor)
      return
    }
    // Its computer takes no edits of it, so a copy is edited instead.
    const copy = await localCopy()
    if (copy) {
      const refusal = chatFileRefusal(file)
      if (refusal === 'original') {
        toast.info(chatFileNoOriginalWords(t))
      } else if (refusal === 'unchecked') {
        toast.info(
          t(
            'components.native-chat.botFile.unchecked',
            'Couldn’t check whether edits can go into this chat, so a copy was opened.'
          )
        )
      }
      editor.openClientFile(copy, customEditor)
    }
  }

  const openUnclaimed = async (): Promise<void> => {
    if (showPreview) {
      if (opensAsText(path) && editor && !isWebClientLocation() && !readOnly()) {
        await openInEditor(OPEN_WITH_BUILT_IN)
      } else {
        showPreview()
      }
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
    await learnReadOnly()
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
    return {
      openWith: currentFileOpenWith(path, readOnly()),
      pick: (choice) => void pick(choice)
    }
  }

  return {
    ask,
    closeAsk: () => setAsk(null),
    needsPlugin,
    readOnly,
    open,
    openOutside,
    openWithMenu,
    pick
  }
}
