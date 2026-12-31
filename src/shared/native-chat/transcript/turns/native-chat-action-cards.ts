// Cards that wait on the reader (an item's question, a connector or new bot offer, a setup step) draw
// after everything else in their turn, so what explains them is read first. Display order only.
import type { NativeChatMessage } from '../../native-chat-types'
import {
  nativeChatBotCardsOf,
  type NativeChatBlockBotCard
} from '../../bot-cards/native-chat-bot-card-kind'
import { nativeChatBotNoteAskedItems } from '../bot-chat/native-chat-bot-note-asks'

type CardRow = Pick<NativeChatMessage, 'id' | 'role' | 'blocks' | 'botItemNote'>

/** `setup`: the run a multi-step setup card belongs to, whose newest card stands for the rest. */
type CardFacts = { acts: boolean; setup?: string }

/** Where a turn's cards stay while its reply still grows, once the reader pressed one. */
export type NativeChatActionCardHold = {
  turnKey: string
  /** The row the cards were drawn under. */
  after: string
  cards: ReadonlySet<string>
}

const cardFacts = new WeakMap<readonly object[], CardFacts | null>()

function factsOfCard(card: NativeChatBlockBotCard): CardFacts | null {
  switch (card.kind) {
    case 'connectorOffer':
    case 'createOffer':
    case 'importPlan':
      return { acts: true }
    case 'googleSetup':
      return {
        acts: card.value.card !== 'progress' && card.value.card !== 'connected',
        setup: `google:${card.value.botId}:${card.value.runId}`
      }
    case 'composioSetup':
      return { acts: card.value.card !== 'ready', setup: `composio:${card.value.botId}` }
    case 'botRequest':
    case 'fileEdit':
    case 'importDone':
    case 'memoryUpdated':
    case 'sentFiles':
    case 'sentSessionRequest':
      return null
  }
}

function factsOf(row: CardRow): CardFacts | null {
  if (row.botItemNote) {
    return nativeChatBotNoteAskedItems(row.botItemNote).length > 0 ? { acts: true } : null
  }
  if (row.role !== 'system' || row.blocks.length === 0) {
    return null
  }
  let facts = cardFacts.get(row.blocks)
  if (facts === undefined) {
    facts = null
    for (const block of row.blocks) {
      const card = block.type === 'text' ? nativeChatBotCardsOf(block)[0] : undefined
      facts ??= card ? factsOfCard(card) : null
    }
    cardFacts.set(row.blocks, facts)
  }
  return facts
}

/** Whether a row is a card the reader acts on, answered or not. */
export function isNativeChatActionCard(row: CardRow): boolean {
  return factsOf(row)?.acts === true
}

/** Whether a row is a card, or a step of a setup, that draws with the turn it was raised in. */
export function isNativeChatTurnCard(row: CardRow): boolean {
  return factsOf(row) !== null
}

/** One stretch of a turn: its cards and last other row, as places in the draw order. */
type TurnStretch = { cards: number[]; last?: number; worked: boolean }

/** `drawOrder` with each turn's action cards after its last other row, in the order they were raised.
 *  A card of no known turn joins the turn it landed inside. Rows of a turn that land after a later
 *  turn's work began don't pull its cards into that turn. */
export function nativeChatActionCardsLast(
  rows: readonly CardRow[],
  turnKeys: readonly (string | undefined)[],
  drawOrder: readonly number[] | null,
  hold: NativeChatActionCardHold | null = null
): readonly number[] | null {
  if (!rows.some(isNativeChatActionCard)) {
    return drawOrder
  }
  const order = drawOrder ?? rows.map((_, index) => index)
  const moved = new Set<number>()
  const cardsAfter = new Map<number, number[]>()
  const movedSetups = new Set<string>()
  const turnRank = new Map<string, number>()
  const open = new Map<string, TurnStretch>()
  let workedRank = -1
  let holdPlace: number | undefined
  const close = (key: string, { cards, last }: TurnStretch): void => {
    open.delete(key)
    for (const card of cards) {
      const held =
        hold?.turnKey === key && hold.cards.has(rows[order[card]!]!.id) ? holdPlace : undefined
      const after = held ?? last
      // Only ever later: a card raised after its turn's last row already draws in place.
      if (after === undefined || after < card) {
        continue
      }
      moved.add(card)
      const group = cardsAfter.get(after)
      if (group) {
        group.push(order[card]!)
      } else {
        cardsAfter.set(after, [order[card]!])
      }
    }
  }
  let turnKey: string | undefined
  for (const [place, index] of order.entries()) {
    const row = rows[index]!
    const own = turnKeys[index]
    turnKey = own ?? turnKey
    if (hold && row.id === hold.after) {
      holdPlace = place
    }
    if (turnKey === undefined) {
      continue
    }
    const rank = turnRank.get(turnKey) ?? turnRank.size
    turnRank.set(turnKey, rank)
    // A waiting message is no work yet: the turn before it may still be going.
    const works = own !== undefined && row.role !== 'user'
    if (works && rank > workedRank) {
      workedRank = rank
      for (const [key, stretch] of open) {
        if (stretch.worked && key !== turnKey) {
          close(key, stretch)
        }
      }
    }
    let stretch = open.get(turnKey)
    if (!stretch) {
      stretch = { cards: [], worked: false }
      open.set(turnKey, stretch)
    }
    stretch.worked ||= works
    const facts = factsOf(row)
    const setup = facts?.setup === undefined ? undefined : `${turnKey}|${facts.setup}`
    // A later step of a moved setup follows it: the newest card is the one that draws.
    if (facts && (facts.acts || movedSetups.has(setup ?? ''))) {
      if (setup !== undefined) {
        movedSetups.add(setup)
      }
      stretch.cards.push(place)
    } else if (own !== undefined) {
      stretch.last = place
    }
  }
  for (const [key, stretch] of open) {
    close(key, stretch)
  }
  return moved.size === 0
    ? drawOrder
    : order.flatMap((index, place) =>
        moved.has(place) ? [] : [index, ...(cardsAfter.get(place) ?? [])]
      )
}

/** Each turn's last row that is no action card, else its last: what its file changes draw under. */
export function nativeChatTurnLastRows(
  rows: readonly CardRow[],
  turnKeys: readonly (string | undefined)[]
): ReadonlyMap<string, number> {
  const last = new Map<string, number>()
  const cardsOnly = new Set<string>()
  turnKeys.forEach((key, index) => {
    if (key === undefined) {
      return
    }
    const card = isNativeChatActionCard(rows[index]!)
    if (!last.has(key) || !card || cardsOnly.has(key)) {
      last.set(key, index)
      if (card) {
        cardsOnly.add(key)
      } else {
        cardsOnly.delete(key)
      }
    }
  })
  return last
}

/** Whether new text would push a pressed card along. Following the end keeps the last card still, but
 *  only once the chat is taller than its view and can scroll. */
export function nativeChatPressHoldsCard(
  followingEnd: boolean,
  view: { scrollHeight: number; clientHeight: number } | null
): boolean {
  return !followingEnd || (view !== null && view.scrollHeight <= view.clientHeight)
}

/** Keeps the pressed card's group where it draws now; null when `id` is no action card in a turn. */
export function nativeChatActionCardHoldAt(
  drawn: readonly CardRow[],
  turnKeys: readonly (string | undefined)[],
  id: string
): NativeChatActionCardHold | null {
  let start = drawn.findIndex((row) => row.id === id)
  if (start === -1 || !isNativeChatActionCard(drawn[start]!)) {
    return null
  }
  let end = start
  while (start > 0 && factsOf(drawn[start - 1]!)) {
    start -= 1
  }
  while (end + 1 < drawn.length && factsOf(drawn[end + 1]!)) {
    end += 1
  }
  const after = drawn[start - 1]
  const at = drawn.findIndex((row) => row.id === id)
  const turnKey = turnKeys.slice(0, at + 1).findLast((key) => key !== undefined)
  return after && turnKey !== undefined
    ? {
        turnKey,
        after: after.id,
        cards: new Set(drawn.slice(start, end + 1).map((row) => row.id))
      }
    : null
}
