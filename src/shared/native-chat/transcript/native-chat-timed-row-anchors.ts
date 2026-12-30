import type { NativeChatMessage } from '../native-chat-types'
import { isNativeChatActionCard } from './turns/native-chat-action-cards'

export type TimedRowMessages = {
  readonly length: number
  at(
    index: number
  ): Pick<NativeChatMessage, 'id' | 'timestamp' | 'role' | 'blocks' | 'botItemNote'> | undefined
}

/** Whether a card draws below rows newer than it, so its time says nothing about its place. */
function drawsLate(messages: TimedRowMessages, index: number): boolean {
  const card = messages.at(index)
  if (!card || card.timestamp === null || !isNativeChatActionCard(card)) {
    return false
  }
  for (let at = index - 1; at >= 0; at -= 1) {
    const row = messages.at(at)
    if (row && row.timestamp !== null && !isNativeChatActionCard(row)) {
      return row.timestamp > card.timestamp
    }
  }
  return false
}

/** Rows that are not part of the conversation but happened during it, such as a worker's approval:
 *  the message each follows is the last dated one at or before its time; null when no message is
 *  dated. A row older than every loaded message waits for the history it belongs to. */
export function anchorNativeChatTimedRows(
  messages: TimedRowMessages,
  rows: readonly { key: string; at: number }[]
): [key: string, messageId: string | null][] {
  const ordered = rows.toSorted((a, b) => a.at - b.at)
  // Invalid dates interrupt the display sort. Look up the other dates in time order anyway.
  const lookup = ordered.some((row) => Number.isNaN(row.at))
    ? ordered.map((_, i) => i).toSorted((a, b) => (ordered[a]!.at || 0) - (ordered[b]!.at || 0))
    : undefined
  const anchors: [string, string | null][] = []
  let cursor = messages.length - 1
  let hasDates = false
  // Earlier prompts can only move the anchor left, even when the messages are out of time order.
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const index = lookup?.[i] ?? i
    const row = ordered[index]!
    while (cursor >= 0) {
      const message = messages.at(cursor)
      if (message && message.timestamp !== null) {
        hasDates = true
        if (Number.isNaN(row.at)) {
          break
        }
        if (message.timestamp <= row.at && !drawsLate(messages, cursor)) {
          anchors[index] = [row.key, message.id]
          break
        }
      }
      cursor -= 1
    }
    if (!hasDates) {
      return ordered.map(({ key }) => [key, null])
    }
  }
  return anchors.filter(Boolean)
}
