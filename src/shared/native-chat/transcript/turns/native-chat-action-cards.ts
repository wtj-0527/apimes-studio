// Cards that wait on the reader (an item's question, a connector or new bot offer, a setup step) draw
// after everything else in their turn, so what explains them is read first. Display order only.
import type { NativeChatMessage } from '../../native-chat-types'
import {
  nativeChatBotCardsOf,
  type NativeChatBlockBotCard
} from '../../bot-cards/native-chat-bot-card-kind'
import { nativeChatBotNoteAskedItems } from '../bot-chat/native-chat-bot-chat-rows'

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

/** `drawOrder` with each turn's action cards after its last other row, in the order they were raised.
 *  A card the host wrote outside any turn joins the turn it landed inside. */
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
  // Places in `order`, not row indexes.
  const cardsByTurn = new Map<string, number[]>()
  const lastRowOf = new Map<string, number>()
  const movedSetups = new Set<string>()
  let holdPlace: number | undefined
  let turnKey: string | undefined
  for (const [place, index] of order.entries()) {
    const row = rows[index]!
    const own = turnKeys[index]
    turnKey = own ?? turnKey
    const facts = factsOf(row)
    const setup = facts?.setup === undefined ? undefined : `${turnKey}|${facts.setup}`
    // A later step of a moved setup follows it: the newest card is the one that draws.
    if (turnKey !== undefined && facts && (facts.acts || movedSetups.has(setup ?? ''))) {
      if (setup !== undefined) {
        movedSetups.add(setup)
      }
      const cards = cardsByTurn.get(turnKey)
      if (cards) {
        cards.push(place)
      } else {
        cardsByTurn.set(turnKey, [place])
      }
      continue
    }
    if (own !== undefined) {
      lastRowOf.set(own, place)
    }
    if (hold && row.id === hold.after) {
      holdPlace = place
    }
  }
  const moved = new Set<number>()
  const cardsAfter = new Map<number, number[]>()
  for (const [key, cards] of cardsByTurn) {
    const last = lastRowOf.get(key)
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
  return moved.size === 0
    ? drawOrder
    : order.flatMap((index, place) =>
        moved.has(place) ? [] : [index, ...(cardsAfter.get(place) ?? [])]
      )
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
  const turnKey = turnKeys.slice(0, end + 1).findLast((key) => key !== undefined)
  return after && turnKey !== undefined
    ? {
        turnKey,
        after: after.id,
        cards: new Set(drawn.slice(start, end + 1).map((row) => row.id))
      }
    : null
}
