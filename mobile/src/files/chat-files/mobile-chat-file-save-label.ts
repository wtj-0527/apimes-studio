import {
  chatFileWriterName,
  type ChatFileWords
} from '../../../../src/shared/chat-files/chat-file-words'
import type { MobileChatFileSaveStatus } from './mobile-chat-file-editing'

/** The save's one or two words for the bar over the file; null when there is nothing to say. */
export function mobileChatFileSaveLabel(
  shown: { unsaved: boolean; status: MobileChatFileSaveStatus | null } | null,
  words: ChatFileWords
): string | null {
  const { t } = words
  const status = shown?.status
  const settled = !shown?.unsaved
  if (status?.state === 'saving' || (!settled && (!status || status.state === 'saved'))) {
    return t('files.chatFile.saving', 'Saving…')
  }
  if (status?.state !== 'saved') {
    return status ? t('files.chatFile.notSaved', 'Not saved') : null
  }
  const who = status.merged && chatFileWriterName(status.merged, words)
  return who && 'name' in who
    ? t('files.chatFile.merged', 'Merged with {{name}}’s changes', { name: who.name })
    : t('files.chatFile.saved', 'Saved')
}
