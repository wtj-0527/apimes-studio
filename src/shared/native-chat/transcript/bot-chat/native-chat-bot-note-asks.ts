// The questions an item note puts to the owner.
import type { BotItemNoteEntry, BotItemNoteView } from '../../../bots/items/bot-item-note'
import { botAct } from '../../../bots/items/bot-item-note-acts'

function byItem(entries: readonly BotItemNoteEntry[]): BotItemNoteEntry[][] {
  const items = new Map<string, BotItemNoteEntry[]>()
  for (const entry of entries) {
    const group = items.get(entry.uid)
    if (group) {
      group.push(entry)
    } else {
      items.set(entry.uid, [entry])
    }
  }
  return [...items.values()]
}

export type NativeChatBotAskedItem = {
  uid: string
  question: string
  questionId?: string
}

const askedByNote = new WeakMap<BotItemNoteView, readonly NativeChatBotAskedItem[]>()

/** The items a note says the bot (or another of its chats or agents) asked the owner about, each as
 *  of its last event; the owner's own notes ask nothing. */
export function nativeChatBotNoteAskedItems(
  note: BotItemNoteView
): readonly NativeChatBotAskedItem[] {
  let asked = askedByNote.get(note)
  if (!asked) {
    asked =
      note.by === 'owner'
        ? []
        : byItem(note.entries).flatMap((entries) => {
            const exact = entries.flatMap((entry) =>
              entry.event === 'commented' && entry.question
                ? [
                    {
                      uid: entry.uid,
                      questionId: entry.question.id,
                      question: entry.question.text
                    }
                  ]
                : []
            )
            if (exact.length || botAct(entries).act !== 'ask') {
              return exact
            }
            const last = entries.at(-1)!
            const comment = entries.findLast((entry) => entry.event === 'commented')
            return [
              {
                uid: last.uid,
                question: comment?.event === 'commented' && comment.text ? comment.text : last.title
              }
            ]
          })
    askedByNote.set(note, asked)
  }
  return asked
}
