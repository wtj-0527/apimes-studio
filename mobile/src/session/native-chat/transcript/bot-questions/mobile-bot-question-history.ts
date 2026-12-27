import { mergeBotItemEvents } from '../../../../../../src/shared/bots/items/bot-item-merge'
import type { BotItemShowRead } from '../../../../../../src/shared/bots/items/bot-item-schema'
import { readBotItem } from '../../../../bots/items/bot-item-operations'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import type { MobileBotQuestionRead } from './mobile-bot-question-state'

/** Older pages read for one question before it is taken as gone from the item's history. */
const MAX_EARLIER_PAGES = 10

/** The new page after what was read before, when the two meet. */
function joined(
  before: MobileBotQuestionRead | 'gone' | undefined,
  page: BotItemShowRead
): MobileBotQuestionRead {
  if (before && before !== 'gone') {
    const events = before.events
    const first = page.events[0]?.id
    // An unchanged suffix keeps both the older cursor and the existing answer pairing.
    const offset = events.length - page.events.length
    if (
      first !== undefined &&
      offset >= 0 &&
      page.events.every((event, i) => event.id === events[offset + i]?.id)
    ) {
      return { item: page.item, events, earlier: before.earlier }
    }
    if (first !== undefined && events.some((event) => event.id === first)) {
      return {
        item: page.item,
        events: mergeBotItemEvents(events, page.events),
        earlier: before.earlier
      }
    }
  }
  return { item: page.item, events: page.events, earlier: page.earlierCursor ?? null }
}

function removeSeenQuestions(
  missing: Set<string | undefined>,
  events: MobileBotQuestionRead['events']
): void {
  for (const event of events) {
    missing.delete(event.id)
    if (missing.size === 0) {
      break
    }
  }
}

export function missingBotQuestions(
  read: MobileBotQuestionRead,
  questionIds: readonly (string | undefined)[]
): Set<string | undefined> | null {
  if (read.earlier === null) {
    return null
  }
  // A healthy watch usually checks one question and has nothing to fetch.
  if (questionIds.length < 16) {
    let missing: Set<string> | null = null
    for (const id of questionIds) {
      if (id !== undefined && !read.events.some((event) => event.id === id)) {
        missing ??= new Set()
        missing.add(id)
      }
    }
    return missing
  }
  const missing = new Set(questionIds)
  missing.delete(undefined)
  removeSeenQuestions(missing, read.events)
  return missing.size ? missing : null
}

export async function readBotQuestionHistory(
  client: RpcClient,
  uid: string,
  questionIds: readonly (string | undefined)[],
  previous: MobileBotQuestionRead | 'gone' | undefined,
  newest: BotItemShowRead
): Promise<MobileBotQuestionRead> {
  const back = joined(previous, newest)
  const missing = missingBotQuestions(back, questionIds)
  if (!missing) {
    return back
  }
  for (let pages = 0; missing.size > 0 && back.earlier !== null; pages += 1) {
    if (pages === MAX_EARLIER_PAGES) {
      // An outstanding question stays open because the host names it.
      back.earlier = null
      break
    }
    const page = await readBotItem(client, uid, { newest: true, before: back.earlier })
    if (page.kind !== 'read') {
      break
    }
    removeSeenQuestions(missing, page.value.events)
    back.events = mergeBotItemEvents(page.value.events, back.events)
    back.earlier = page.value.earlierCursor ?? null
  }
  return back
}

/** Whether a read again says nothing new. */
export function sameBotQuestionRead(
  left: MobileBotQuestionRead | 'gone' | undefined,
  right: MobileBotQuestionRead | 'gone'
): boolean {
  if (left === right) {
    return true
  }
  if (left === undefined || left === 'gone' || right === 'gone') {
    return false
  }
  return (
    left.earlier === right.earlier &&
    left.item.version === right.item.version &&
    left.item.status === right.item.status &&
    left.item.waitingAsk === right.item.waitingAsk &&
    left.item.lastEventId === right.item.lastEventId &&
    (left.events === right.events ||
      (left.events.length === right.events.length &&
        left.events.every((event, index) => event.id === right.events[index]?.id))) &&
    JSON.stringify(left.item.question ?? null) === JSON.stringify(right.item.question ?? null)
  )
}

export type BotQuestionAnswerData = { text: string; answers: string; requestId?: string }

/** The read with the owner's answer on it, as the host stored it: the item moved on. */
export function answeredBotQuestionRead(
  { item: { waitingAsk: _answered, ...item }, events, earlier }: MobileBotQuestionRead,
  eventId: string,
  data: BotQuestionAnswerData
): MobileBotQuestionRead {
  return {
    item: { ...item, status: 'working', question: null, lastEventId: eventId },
    events: [
      ...events,
      { id: eventId, kind: 'commented', actor: { kind: 'owner' }, data, at: Date.now() }
    ],
    earlier
  }
}
