import { expect, it } from 'vitest'
import type { BotItemNoteEntry } from '../../../../../../src/shared/bots/items/bot-item-note'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { foldBotTurnNotes } from './mobile-bot-item-note-turns'

const ITEM = { uid: 'i1', number: 1, title: 'Publish' }

function row(sequence: number, id: string, entry?: BotItemNoteEntry): NativeChatMessage {
  return {
    id,
    role: entry ? 'system' : 'assistant',
    blocks: [{ type: 'text', text: id }],
    timestamp: sequence,
    source: 'transcript',
    journalPosition: { sequence, index: 0 },
    ...(entry ? { botItemNote: { noteId: id, by: 'bot', entries: [entry] } } : {})
  }
}

it('draws a turn’s merged items at its question, each item as its latest note left it', () => {
  const made = row(1, 'made', { ...ITEM, status: 'working', event: 'made' })
  const asked = row(2, 'asked', {
    ...ITEM,
    status: 'needs_you',
    event: 'commented',
    text: 'Publish it?',
    question: { id: 'q1', text: 'Publish it?' }
  })
  const done = row(3, 'done', {
    ...ITEM,
    status: 'done',
    event: 'status',
    from: 'needs_you',
    to: 'done'
  })
  // The question draws after the reply, below the later Done note.
  const rows = foldBotTurnNotes([made, done, row(4, 'reply'), asked], ['t', 't', 't', 't'])
  expect(
    rows.map(({ id, botItemNote }) => [id, botItemNote?.entries.map((e) => e.status)])
  ).toEqual([
    ['made', undefined],
    ['done', undefined],
    ['reply', undefined],
    ['asked', ['working', 'needs_you', 'done']]
  ])
})
