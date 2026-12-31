// Who changed a chat's file and when, in the same words on every screen.
import {
  otherPersonTypistWords,
  personTypistOf,
  typistOtherThanViewer
} from '../../agent-session/journal/agent-journal-typed-by'
import { getNativeChatMessageTimeFormatter } from '../transcript/messages/native-chat-message-time'
import type { ChatFileEdit, ChatFileVersion, ChatFileWriter } from '../../chat-files/chat-file-edit'

type Translate = (key: string, fallback: string, values?: Record<string, unknown>) => string

export type ChatFileWords = {
  t: Translate
  locale?: string | undefined
  /** The account looking, where this screen knows it. */
  viewer?: string | null | undefined
  /** The chat's agent, by the name the chat shows. */
  agentName?: string | undefined
}

/** `you`, someone's name, or null for a program nobody can name. */
export function chatFileWriterName(
  by: ChatFileWriter,
  { t, viewer, agentName }: ChatFileWords
): { you: true } | { name: string } | null {
  if (by.by === 'outside') {
    return null
  }
  if (by.by === 'sent' || by.by === 'agent') {
    return { name: agentName ?? t('components.native-chat.botFile.agent', 'The agent') }
  }
  const typist = personTypistOf(by)
  // Nobody can tell whether it was the viewer: the name they gave is safer than "you".
  const unsure = !viewer && typist?.own === undefined && typist?.name ? typist : undefined
  const other = typistOtherThanViewer(typist, viewer) ?? unsure
  return other ? { name: otherPersonTypistWords(other, t).name } : { you: true }
}

export function chatFileTime(at: number, { t, locale }: ChatFileWords, now = new Date()): string {
  return getNativeChatMessageTimeFormatter(locale).format(new Date(at), now, (time) =>
    t('components.native-chat.botFile.yesterday', 'Yesterday {{time}}', { time })
  )
}

/** "Edited by you · 14:32", under the file's name. */
export function chatFileEditedMeta(edit: Pick<ChatFileEdit, 'at' | 'by'>, words: ChatFileWords) {
  const who = chatFileWriterName(edit.by, words)
  const time = chatFileTime(edit.at, words)
  return who === null
    ? words.t('components.native-chat.botFile.edited', 'Edited · {{time}}', { time })
    : 'you' in who
      ? words.t('components.native-chat.botFile.editedByYou', 'Edited by you · {{time}}', { time })
      : words.t('components.native-chat.botFile.editedBy', 'Edited by {{name}} · {{time}}', {
          name: who.name,
          time
        })
}

/** The chat's own line about an edit. */
export function chatFileEditLine(edit: ChatFileEdit, words: ChatFileWords): string {
  const who = chatFileWriterName(edit.by, words)
  const values = { file: edit.name, time: chatFileTime(edit.at, words) }
  return who === null
    ? words.t('components.native-chat.botFile.lineUnknown', '“{{file}}” was edited · {{time}}', {
        ...values
      })
    : 'you' in who
      ? words.t('components.native-chat.botFile.lineYou', 'You edited “{{file}}” · {{time}}', {
          ...values
        })
      : words.t(
          'components.native-chat.botFile.lineOther',
          '{{name}} edited “{{file}}” · {{time}}',
          {
            ...values,
            name: who.name
          }
        )
}

/** A version's row: what it is, and who made it when. */
export function chatFileVersionWords(
  version: ChatFileVersion,
  words: ChatFileWords
): { title: string; detail: string } {
  const { t } = words
  const time = chatFileTime(version.at, words)
  const who = chatFileWriterName(version.by, words)
  const name =
    who === null
      ? t('components.native-chat.botFile.unknownWriter', 'Changed elsewhere')
      : 'you' in who
        ? t('components.native-chat.botFile.you', 'You')
        : who.name
  if (version.original) {
    const sent = words.agentName
      ? t('components.native-chat.botFile.sentBy', 'Sent by {{name}} · {{time}}', {
          name: words.agentName,
          time
        })
      : t('components.native-chat.botFile.sentAt', 'Sent · {{time}}', { time })
    return { title: t('components.native-chat.botFile.original', 'Original'), detail: sent }
  }
  return version.current
    ? {
        title: t('components.native-chat.botFile.current', 'Current version'),
        detail: `${name} · ${time}`
      }
    : { title: name, detail: time }
}
