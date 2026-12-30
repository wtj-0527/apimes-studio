import { expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../agent-session/journal/agent-session-journal-types'
import { projectStructuredItemToNativeChat } from '../../../agent-session/view/structured-agent-session-projection'
import { projectStructuredOrcaCardItem } from '../../../structured-automation-saved-projection'
import { nativeChatActionCardHoldAt } from './native-chat-action-cards'
import { nativeChatRowsInDrawOrder } from './native-chat-turn-grouping'
import { nativeChatTurnMembership } from './native-chat-turn-membership'

type Body = AgentJournalItemBody
const item = (
  sequence: number,
  itemId: string,
  turn: string | null,
  body: Body
): AgentJournalRenderItem => ({
  itemId,
  revision: 1,
  sequence,
  observedAt: sequence * 1000,
  body,
  turnScope: turn === null ? { kind: 'thread' } : { kind: 'turn', turnItemId: turn }
})
const said = (role: 'user' | 'assistant', text: string): Body => ({
  kind: 'message',
  role,
  blocks: [{ type: 'text', text }]
})
const turn = (turnId: string, userItemId: string, state: 'running' | 'completed'): Body => ({
  kind: 'turn',
  turnId,
  state,
  userItemId,
  startedAt: 1
})
const ask = (id: string): Body => ({
  kind: 'bot-item-note',
  noteId: id,
  by: 'bot',
  entries: [
    {
      uid: id,
      number: 1,
      title: 'Publish',
      status: 'needs_you',
      event: 'commented',
      text: 'Publish it?',
      question: { id: `q-${id}`, text: 'Publish it?' }
    }
  ]
})
const offer = {
  kind: 'status' as const,
  text: 'Connect GitHub',
  connectorOffer: { botId: 'b1', source: 'github' }
}

function draw(items: readonly AgentJournalRenderItem[], pressed?: [string, typeof items]) {
  const read = (of: typeof items, hold?: ReturnType<typeof nativeChatActionCardHoldAt>) => {
    const rows = of.flatMap(
      (each) => projectStructuredOrcaCardItem(each) ?? projectStructuredItemToNativeChat(each) ?? []
    )
    const { drawOrder, turnKeys } = nativeChatTurnMembership(
      rows,
      { items: of, submissions: [] },
      undefined,
      hold
    )
    return {
      rows: nativeChatRowsInDrawOrder(rows, drawOrder),
      turnKeys: nativeChatRowsInDrawOrder(turnKeys, drawOrder)
    }
  }
  if (!pressed) {
    return read(items).rows.map(({ id }) => id)
  }
  const before = read(pressed[1])
  const hold = nativeChatActionCardHoldAt(before.rows, before.turnKeys, pressed[0])
  expect(hold).not.toBeNull()
  return read(items, hold).rows.map(({ id }) => id)
}

const opened = (state: 'running' | 'completed') => [
  item(1, 'u1', null, said('user', 'Ship it')),
  item(2, 't1', null, turn('1', 'u1', state))
]

it('draws every question of a turn after its last words, in the order they were raised', () => {
  const items = [
    ...opened('completed'),
    item(3, 'ask1', 't1', ask('a')),
    item(4, 'mid', 't1', said('assistant', 'Checking')),
    item(5, 'offer', null, offer),
    item(6, 'ask2', 't1', ask('b')),
    item(7, 'end', 't1', said('assistant', 'Here is why'))
  ]
  expect(draw(items)).toEqual(['u1', 'mid', 'end', 'ask1', 'offer', 'ask2'])
})

it('draws a question last in a turn whose start is not loaded', () => {
  const tail = [
    item(3, 'ask1', 't1', ask('a')),
    item(4, 'end', 't1', said('assistant', 'Here is why')),
    item(5, 'u2', null, said('user', 'Yes'))
  ]
  expect(draw(tail)).toEqual(['end', 'ask1', 'u2'])
})

it('leaves an old card in its own turn when the chat goes on', () => {
  const items = [
    ...opened('completed'),
    item(3, 'ask1', 't1', ask('a')),
    item(4, 'end', 't1', said('assistant', 'Here is why')),
    item(5, 'u2', null, said('user', 'Yes')),
    item(6, 't2', null, turn('2', 'u2', 'completed')),
    item(7, 'ask2', 't2', ask('b')),
    item(8, 'u3', null, said('user', 'Go')),
    item(9, 't3', null, turn('3', 'u3', 'completed')),
    item(10, 'done', 't3', said('assistant', 'Published'))
  ]
  expect(draw(items)).toEqual(['u1', 'end', 'ask1', 'u2', 'ask2', 'u3', 'done'])
})

it('keeps a pressed card where it was until its turn ends', () => {
  const before = [
    ...opened('running'),
    item(3, 'ask1', 't1', ask('a')),
    item(4, 'mid', 't1', said('assistant', 'Checking'))
  ]
  const end = item(5, 'end', 't1', said('assistant', 'Here is why'))
  expect(draw([...before, end])).toEqual(['u1', 'mid', 'end', 'ask1'])
  expect(draw([...before, end], ['ask1', before])).toEqual(['u1', 'mid', 'ask1', 'end'])
  const settled = [...opened('completed'), ...before.slice(2), end]
  expect(draw(settled, ['ask1', before])).toEqual(['u1', 'mid', 'end', 'ask1'])
})
