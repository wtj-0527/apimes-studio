import { useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { OpenWithMenu } from '@/components/file-actions/open-with/OpenWithMenu'
import type { ChatFileEdit } from '#shared/chat-files/chat-file-edit'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import {
  startBotFileDownload,
  useBotFileDownloadState,
  type BotFileDownloadState
} from './bot-file-download-store'
import type { ChatFileCardMenu } from './chat-file-card-menu'
import { showSavedBotFileInFolder } from './saved-bot-file-open'
import { useBotFileOpen } from './use-bot-file-open'
import { useChatFileEdit } from './versions/chat-file-edits'
import { ChatFileVersionsDialog } from './versions/ChatFileVersionsDialog'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

/** One of the chat's files as its card, tile and menus treat it: where its save stands, who last
 *  changed it, and what can be done with it. `dialogs` must be drawn beside it. */
export function useChatFileCard({
  path,
  target,
  visible,
  showPreview
}: {
  path: string
  target: RuntimeClientTarget | null
  /** False while this chat is mounted but not shown. */
  visible: boolean
  /** Null for a file the chat cannot show. */
  showPreview: (() => void) | null
}): {
  state: BotFileDownloadState
  edit: ChatFileEdit | undefined
  revision: number
  download: () => void
  opening: ReturnType<typeof useBotFileOpen>
  menu: ChatFileCardMenu
  dialogs: React.JSX.Element
} {
  const edit = useChatFileEdit(path)
  const revision = edit?.revision ?? 0
  const [listsVersions, setListsVersions] = useState(false)
  if (listsVersions && !visible) {
    setListsVersions(false)
  }
  const downloaded = useBotFileDownloadState(path, target)
  // A copy saved before the last edit is no longer this file.
  const stale = downloaded.status === 'done' && (downloaded.revision ?? 0) !== revision
  const state: BotFileDownloadState = stale ? { status: 'idle' } : downloaded
  const savedPath = state.status === 'done' ? state.savedPath : null
  const download = () => void startBotFileDownload(path, target, { toDownloads: true, revision })
  const opening = useBotFileOpen({ path, target, revision, savedPath, showPreview })
  return {
    state,
    edit,
    revision,
    download,
    opening,
    menu: {
      download,
      openSaved: savedPath ? () => void opening.openOutside() : null,
      // A browser asks, or not, by itself.
      saveAs: isWebClientLocation()
        ? null
        : () => void startBotFileDownload(path, target, { revision }),
      showFolder: savedPath
        ? () => void showSavedBotFileInFolder({ path, target, savedPath })
        : null,
      openWith: opening.openWithMenu,
      versions: edit ? () => setListsVersions(true) : null
    },
    dialogs: (
      <>
        {listsVersions && (
          <ChatFileVersionsDialog
            path={path}
            target={target ?? LOCAL}
            onClose={() => setListsVersions(false)}
          />
        )}
        {opening.ask && (
          <OpenWithMenu
            openWith={opening.ask.openWith}
            anchor={opening.ask.button}
            onPick={(choice) => void opening.pick(choice)}
            onClose={opening.closeAsk}
          />
        )}
      </>
    )
  }
}
