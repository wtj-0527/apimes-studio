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
import { offsetSentImagePromptMarkers } from '#shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import type { QueuedMessageRow } from './queued-message-table'
import {
  QUEUE_BATCH_BLOCK_COPY,
  type AgentSessionQueueBatchBlock
} from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { sanitizeDeviceLabel } from '#shared/remote-runtime/pairing/device-key-proof'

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
  const senders = senderMarks(cards.map(({ body }) => cardSender(body.typedBy, ownerPhones)))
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
  let imagesBefore = 0
  for (const [index, { body }] of cards.entries()) {
    const sender = senders[index]
    const imageCount = body.blocks.filter((block) => block.type === 'image-ref').length
    appendText(
      `${index ? '\n\n---\n\n' : ''}Queued ${index + 1}${sender ? ` (from ${sender})` : ''}\n\n`
    )
    let adjacentText = false
    for (const block of body.blocks) {
      if (block.type === 'text') {
        if (block.text.length > 0) {
          if (adjacentText) {
            appendText('\n')
          }
          appendText(offsetSentImagePromptMarkers(block.text, imageCount, imagesBefore))
          adjacentText = true
        }
      } else {
        flushText()
        spend(Buffer.byteLength(JSON.stringify(block)) + Number(blocks.length > 0))
        blocks.push(block)
        adjacentText = false
      }
    }
    imagesBefore += imageCount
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

type CardSender = 'owner' | { accountId: string; name: string }

/** Whose words a card is, by account and never by name; undefined when no one can say. */
function cardSender(
  typedBy: AgentJournalMessageItem['typedBy'],
  ownerPhones: readonly string[]
): CardSender | undefined {
  if (
    typedBy?.by === 'host' ||
    (typedBy?.by === 'device' &&
      (typedBy.own === true ||
        (typedBy.own === undefined &&
          typedBy.accountId === undefined &&
          ownerPhones.includes(typedBy.deviceId))))
  ) {
    return 'owner'
  }
  return typistOtherThanViewer(personTypistOf(typedBy), undefined)
}

/** Each part's sender as the agent reads it. A teammate's name is always quoted behind the word
 *  "teammate", so none they pick reads as the owner. The owner is marked only beside a teammate. */
function senderMarks(senders: readonly (CardSender | undefined)[]): (string | undefined)[] {
  const beside = senders.some((sender) => typeof sender === 'object')
  const accountsOfName = new Map<string, string[]>()
  return senders.map((sender) => {
    if (typeof sender !== 'object') {
      return sender && beside ? 'the owner' : undefined
    }
    const name = quotableName(sender.name)
    const accounts = accountsOfName.get(name) ?? []
    accountsOfName.set(name, accounts)
    if (!accounts.includes(sender.accountId)) {
      accounts.push(sender.accountId)
    }
    const nth = accounts.indexOf(sender.accountId) + 1
    return `teammate${name ? ` "${name}"` : ''}${nth > 1 ? ` #${nth}` : ''}`
  })
}

/** A name on one line that can't close its quotes or the heading's parenthesis; apostrophes stay. */
function quotableName(name: string): string {
  const plain = name.replace(/(?![‘’])["＂\p{Ps}\p{Pe}\p{Pi}\p{Pf}]/gu, '').replace(/\s+/g, ' ')
  return sanitizeDeviceLabel(plain, '')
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
