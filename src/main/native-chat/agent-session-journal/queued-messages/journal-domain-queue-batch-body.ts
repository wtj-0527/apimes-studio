import { isDeepStrictEqual } from 'node:util'
import { typedOnAnotherDevice } from '../../../bots/turns/bot-typed-in-orca'
import {
  personTypistOf,
  typistOtherThanViewer
} from '../../../../shared/agent-session/journal/agent-journal-typed-by'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  AgentSessionRefusalError,
  refuseUnclassified
} from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import {
  MAX_PROMPT_BYTES,
  SendBodyStructure
} from '../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { BOT_OWNER_FALLBACK_NAME } from '#shared/bots/chats/bot-home-of'
import type { QueuedMessageRow } from './queued-message-table'
import {
  QUEUE_BATCH_BLOCK_COPY,
  type AgentSessionQueueBatchBlock
} from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'

export function refuseBatch(block: AgentSessionQueueBatchBlock): never {
  throw new AgentSessionRefusalError(
    refuseUnclassified('agent_session_operation_invalid', QUEUE_BATCH_BLOCK_COPY[block])
  )
}

export function combinedQueueBody(
  cards: readonly Pick<QueuedMessageRow, 'body'>[],
  /** Phones paired at this computer itself: their stamp alone can't say they are the owner's. */
  ownerPhones: readonly string[] = []
): AgentJournalMessageItem {
  const typists = cards.map(({ body }) => cardTypist(body.typedBy, ownerPhones))
  // The owner is named only beside someone else's words.
  const mixed = cards.some(({ body }, i) => body.typedBy?.by === 'device' && typists[i] !== OWNER)
  const blocks: AgentJournalMessageItem['blocks'] = []
  const skills: NonNullable<AgentJournalMessageItem['skills']> = []
  let remaining = MAX_PROMPT_BYTES - 2 // Array brackets
  const spend = (bytes: number) => {
    remaining -= bytes
    if (remaining < 0) {
      refuseBatch('limits')
    }
  }
  let text: string[] = []
  const appendText = (fragment: string) => {
    if (!text.length) {
      spend('{"type":"text","text":""}'.length + Number(blocks.length > 0))
    }
    if (fragment.length > remaining) {
      refuseBatch('limits')
    }
    // Adjacent message fragments always have a newline between them.
    spend(Buffer.byteLength(JSON.stringify(fragment)) - 2)
    text.push(fragment)
  }
  const flushText = () => {
    if (text.length) {
      blocks.push({ type: 'text', text: text.join('') })
      text = []
    }
  }
  for (const [index, { body }] of cards.entries()) {
    const typist = typists[index] === OWNER && !mixed ? undefined : typists[index]
    appendText(
      `${index ? '\n\n---\n\n' : ''}Queued ${index + 1}${typist ? ` (from ${typist})` : ''}\n\n`
    )
    let adjacentText = false
    for (const block of body.blocks) {
      if (block.type === 'text') {
        if (block.text.length > 0) {
          if (adjacentText) {
            appendText('\n')
          }
          appendText(block.text)
          adjacentText = true
        }
      } else {
        flushText()
        spend(Buffer.byteLength(JSON.stringify(block)) + Number(blocks.length > 0))
        blocks.push(block)
        adjacentText = false
      }
    }
    if (body.skills) {
      skills.push(...body.skills)
    }
  }
  flushText()
  const parsed = SendBodyStructure.safeParse({
    kind: 'message',
    role: 'user',
    blocks,
    ...(skills.length ? { skills } : {})
  })
  if (!parsed.success) {
    refuseBatch('limits')
  }
  const typedBy = combinedTypedBy(cards)
  return { ...parsed.data, ...(typedBy ? { typedBy } : {}) }
}

const OWNER = BOT_OWNER_FALLBACK_NAME

/** Whose words a card is, for its part of the batch; undefined when no one can say. */
function cardTypist(
  typedBy: AgentJournalMessageItem['typedBy'],
  ownerPhones: readonly string[]
): string | undefined {
  if (
    typedBy?.by === 'host' ||
    (typedBy?.by === 'device' &&
      (typedBy.own === true ||
        (typedBy.own === undefined &&
          typedBy.accountId === undefined &&
          ownerPhones.includes(typedBy.deviceId))))
  ) {
    return OWNER
  }
  return typistOtherThanViewer(personTypistOf(typedBy), undefined)?.name.replace(/[\r\n]+/g, ' ')
}

function combinedTypedBy(
  cards: readonly Pick<QueuedMessageRow, 'body'>[]
): AgentJournalMessageItem['typedBy'] {
  const first = cards[0]?.body.typedBy
  if (cards.every(({ body }) => isDeepStrictEqual(body.typedBy, first))) {
    return first
  }
  // Cards of several senders name none of them, but still count as another device's: one known to be
  // someone else's if there is any, so their order doesn't matter.
  const others = cards.filter(typedOnAnotherDevice).map(({ body }) => body.typedBy)
  const typedBy =
    others.find((other) => other?.by !== 'host' && other?.own === false) ??
    others[0] ??
    cards.find(({ body }) => body.typedBy?.by === 'agent')?.body.typedBy
  return typedBy?.by === 'device'
    ? // No one's account: the device alone would sign the whole batch as the person it is paired to.
      { by: 'device', deviceId: typedBy.deviceId, accountId: '', own: typedBy.own }
    : typedBy
}
