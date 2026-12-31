import {
  chatFileWriterName,
  type ChatFileWords
} from '../../../../src/shared/native-chat/chat-files/chat-file-words'
import type { MobileChatFileSaveStatus } from './mobile-chat-file-editing'
import type { MobileChatFileRefusal } from './mobile-chat-file-saves'

/** Said wherever a chat's file can't be changed because the chat never kept, or lost, what was sent. */
export const mobileChatFileNoOriginalWords = (t: ChatFileWords['t']): string =>
  t(
    'files.chatFile.noOriginal',
    'This chat has no safe copy of the original, so edits can’t go into it. Download a copy to edit.'
  )

/** Said over edits that are here while the original isn't. */
export const mobileChatFileOriginalLostWords = (t: ChatFileWords['t']): string =>
  t(
    'files.chatFile.originalLost',
    'This chat has no safe copy of the original, so edits can’t go into it. A downloaded copy includes your changes.'
  )

/** Why the page's edit button can't edit, and what would help. */
export function mobileChatFileRefusalWords(
  t: ChatFileWords['t'],
  refusal: MobileChatFileRefusal | null,
  computer: string | null | undefined
): string {
  if (refusal === 'original') {
    return mobileChatFileNoOriginalWords(t)
  }
  return refusal === 'unchecked'
    ? t(
        'files.chatFile.unchecked',
        'Couldn’t check whether this file can be edited. Try again in a moment.'
      )
    : t('files.chatFile.updateHost', 'Update APIMes Studio on “{{computer}}” to edit here.', {
        computer: computer ?? t('files.chatFile.thatComputer', 'the chat’s computer')
      })
}

/** The save's one or two words for the bar over the file; null when there is nothing to say.
 *  `isDraft`: the file itself couldn't be opened, so nothing is being saved into it. */
export function mobileChatFileSaveLabel(
  shown: { unsaved: boolean; status: MobileChatFileSaveStatus | null } | null,
  words: ChatFileWords,
  isDraft = false
): string | null {
  const { t } = words
  if (isDraft) {
    return t('files.chatFile.notSaved', 'Not saved')
  }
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
