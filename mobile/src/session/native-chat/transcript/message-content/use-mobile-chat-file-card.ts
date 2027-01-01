import { useContext, useEffect, useState } from 'react'
import {
  chatFileEditedMeta,
  type ChatFileWords
} from '../../../../../../src/shared/native-chat/chat-files/chat-file-words'
import {
  chatFileBaseName,
  chatFileTypeLabel
} from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import {
  ExternalLink,
  Download,
  Ellipsis,
  History,
  Play,
  RotateCw,
  Share,
  X,
  type AppIcon
} from '../../../../components/icons/app-icons'
import type { ActionSheetAction } from '../../../../components/sheets/ActionSheetModal'
import {
  cancelMobileBotFileDownload,
  mobileBotFileSize,
  startMobileBotFileDownload,
  type MobileBotFileState
} from '../../../../files/attachments/mobile-bot-file-downloads'
import { useSavedFileOpener } from '../../../../files/attachments/SavedFileActions'
import { useOpenOnceSaved } from '../../../../files/attachments/use-open-once-saved'
import { useMobileChatFileEdit } from '../../../../files/chat-files/mobile-chat-file-edits'
import { formatPreviewByteLength } from '../../../../files/preview/mobile-file-preview-response'
import { useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { useFileSharer } from '../../../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../../../platform/file-sharing/file-sharer-contract'
import { MobileBotCardHostContext } from '../bot-cards/mobile-bot-card-host'
import { useMobileChatFileWords } from './use-mobile-chat-file-words'

export type MobileChatFileTool = { Icon: AppIcon; label: string; run: () => void }

/** One of the chat's files as its card, tile and menu treat it: its save, who last changed it, and
 *  what can be done with it. */
export function useMobileChatFileCard(path: string) {
  const words = useMobileChatFileWords()
  const { t } = words
  const locale = useMobileUiLocale()
  const sharer = useFileSharer()
  const client = useContext(MobileBotCardHostContext)?.client ?? null
  const edit = useMobileChatFileEdit(path)
  const revision = edit?.revision ?? 0
  const { state, saved, note: openNote, clearNote } = useSavedFileOpener(path, sharer)
  const [measured, setMeasured] = useState<{ revision: number; bytes: number } | null>(null)
  useEffect(() => {
    let live = true
    void mobileBotFileSize(client, path).then(
      (bytes) => live && bytes !== null && setMeasured({ revision, bytes })
    )
    return () => {
      live = false
    }
  }, [client, path, revision])
  const [sheet, setSheet] = useState<'menu' | 'versions' | null>(null)
  const name = chatFileBaseName(path)
  const running = state.status === 'running'
  const paused = running && state.phase === 'paused'
  const failed = state.status === 'failed'
  const start = sharer
    ? () => {
        clearNote()
        startMobileBotFileDownload(sharer, path)
      }
    : null
  const openOnceSaved = useOpenOnceSaved(state.status, saved?.open)
  const cancel = () => cancelMobileBotFileDownload(path, sharer)
  const keepsFiles = sharer?.open !== undefined
  // An APK only ever shows its folder.
  const isPackage = /\.apk$/i.test(path)
  // For a file with no preview: saved, then opened; an iPhone's share sheet is its way to another app.
  const saveAndOpen =
    start && keepsFiles && !isPackage
      ? () => {
          openOnceSaved()
          start()
        }
      : start
  const openWith = saved
    ? (saved.open ?? saved.openFolder)
    : keepsFiles && !isPackage
      ? saveAndOpen
      : null
  // Each raises system UI or another sheet, which must wait for this one to leave.
  const actions: ActionSheetAction[] = [
    ...(start && !saved
      ? [
          keepsFiles
            ? { id: 'download', label: t('chat.botFile.download', 'Download'), icon: Download }
            : { id: 'share', label: t('chat.botFile.saveOrShare', 'Save or share…'), icon: Share }
        ].map((action) => ({ ...action, closeBeforePress: true, onPress: start }))
      : []),
    ...(openWith
      ? [
          {
            id: 'open-with',
            label:
              saved && !saved.open ? saved.folderLabel : t('chat.botFile.openWith', 'Open with…'),
            icon: ExternalLink,
            closeBeforePress: true,
            onPress: openWith
          }
        ]
      : []),
    ...(edit && client
      ? [
          {
            id: 'versions',
            label: t('chat.botFile.versions', 'Version history'),
            icon: History,
            closeBeforePress: true,
            onPress: () => setSheet('versions')
          }
        ]
      : [])
  ]
  const more: MobileChatFileTool | null =
    actions.length > 0
      ? {
          Icon: Ellipsis,
          label: t('chat.botFile.more', 'More'),
          run: () => setSheet('menu')
        }
      : null
  const cancelTool = { Icon: X, label: t('chat.botFile.cancel', 'Cancel download'), run: cancel }
  const tools: MobileChatFileTool[] = paused
    ? [
        cancelTool,
        ...(start ? [{ Icon: Play, label: t('downloads.resume', 'Resume'), run: start }] : [])
      ]
    : running
      ? [cancelTool]
      : failed && start
        ? [{ Icon: RotateCw, label: t('chat.botFile.retry', 'Retry download'), run: start }]
        : more
          ? [more]
          : []
  const size =
    measured?.revision === revision
      ? formatPreviewByteLength(measured.bytes, t, locale)
      : (chatFileTypeLabel(name) ?? t('chat.botFile.file', 'File'))
  return {
    client,
    name,
    revision,
    state,
    running,
    paused,
    failed,
    percent: running ? (state.progress?.percent ?? 0) : 0,
    openNote,
    /** What has arrived, while the line under the name is about that. */
    transfer: openNote ? null : fileTransfer(state),
    size,
    /** Null while the size alone goes under the name. */
    news: openNote ?? cardNews(state, edit, size, words),
    /** Nothing here can open or save it. */
    outdated: !sharer,
    saved,
    saveAndOpen,
    tools,
    actions,
    sheet,
    setSheet
  }
}

export type MobileChatFileCardControls = ReturnType<typeof useMobileChatFileCard>

/** That the file changed is said until the new one is a little on its way. */
const CHANGED_NEWS_PERCENT = 5

function fileTransfer(state: MobileBotFileState): { bytes: number; total: number } | null {
  if (state.status !== 'running' || state.phase === 'paused' || state.phase === 'waiting') {
    return null
  }
  const { progress, phase } = state
  return !progress?.total || (phase === 'changed' && progress.percent < CHANGED_NEWS_PERCENT)
    ? null
    : progress
}

/** A save under way, done or failed, else who changed the file. */
function cardNews(
  state: MobileBotFileState,
  edit: ReturnType<typeof useMobileChatFileEdit>,
  size: string,
  words: ChatFileWords
): string | null {
  const { t } = words
  switch (state.status) {
    case 'running': {
      if (state.phase === 'paused') {
        return t('downloads.paused', 'Paused')
      }
      if (state.phase === 'waiting') {
        return t('downloads.waiting', 'Waiting for connection')
      }
      if (state.phase === 'changed') {
        return t('downloads.changed', 'File changed. Restarted from the beginning.')
      }
      return state.progress && state.progress.total > 0
        ? t('chat.botFile.downloading', 'Downloading {{percent}}%', {
            percent: state.progress.percent
          })
        : t('chat.botFile.starting', 'Starting download…')
    }
    case 'failed':
      return state.error instanceof FileShareRefusedError
        ? state.error.message
        : t('chat.botFile.failed', "Couldn't download. Retry when connected.")
    case 'done':
      return edit
        ? chatFileEditedMeta(edit, words)
        : t('chat.botFile.saved', 'Saved · {{size}}', { size })
    case 'idle':
      return edit ? chatFileEditedMeta(edit, words) : null
  }
}
