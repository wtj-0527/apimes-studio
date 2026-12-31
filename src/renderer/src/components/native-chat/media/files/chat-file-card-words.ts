import type { Translate } from '@/i18n/use-translate'
import type { ChatFileEdit } from '#shared/chat-files/chat-file-edit'
import {
  chatFileEditedMeta,
  type ChatFileWords
} from '#shared/native-chat/chat-files/chat-file-words'
import { verbatim } from '#shared/branding/apimes-brand'
import { chatFileTypeLabel } from '#shared/native-chat/attachments/chat-file-name'
import { formatBytes } from '#shared/text/format-bytes'
import { basename, dirname } from '@/lib/path'
import type { BotFileDownloadState } from './bot-file-download-store'

/** The line under a file's name: a save under way or failed, else who changed it, else its size. */
export function chatFileCardMeta({
  state,
  size,
  name,
  edit,
  words
}: {
  state: BotFileDownloadState
  size: number | null
  name: string
  edit: ChatFileEdit | undefined
  words: ChatFileWords
}): string {
  const { t } = words
  if (state.status === 'running') {
    return state.total > 0
      ? t('components.native-chat.botFile.downloading', 'Downloading {{percent}}%', {
          percent: downloadPercent(state)
        })
      : t('components.native-chat.botFile.starting', 'Starting download…')
  }
  if (state.status === 'failed') {
    return state.reason
  }
  if (edit) {
    return chatFileEditedMeta(edit, words)
  }
  const measured = fileSizeOrType(size, name, t)
  return state.status === 'done' ? savedMeta(state.savedPath, measured, t) : measured
}

export function fileSizeOrType(
  size: number | null,
  name: string,
  t: ChatFileWords['t'] | Translate
): string {
  return size === null
    ? (chatFileTypeLabel(name) ?? t('components.native-chat.botFile.file', 'File'))
    : formatBytes(size)
}

export function downloadPercent(state: BotFileDownloadState): number {
  return state.status === 'running' && state.total > 0
    ? Math.floor((state.bytes * 100) / state.total)
    : 0
}

function savedMeta(savedPath: string | null, size: string, t: ChatFileWords['t']): string {
  if (!savedPath) {
    return t('components.native-chat.botFile.saved', 'Saved · {{size}}', { size })
  }
  const parent = dirname(savedPath)
  const folder = basename(parent) || parent
  // macOS and Windows show this folder by its translated name.
  return folder.toLowerCase() === 'downloads'
    ? t('components.native-chat.botFile.savedToDownloads', 'Saved to Downloads · {{size}}', {
        size
      })
    : t('components.native-chat.botFile.savedToFolder', 'Saved to {{folder}} · {{size}}', {
        folder: verbatim(folder),
        size
      })
}
