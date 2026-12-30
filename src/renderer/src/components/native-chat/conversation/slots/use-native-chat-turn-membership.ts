import { useMemo, useState } from 'react'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import {
  nativeChatActionCardHoldAt,
  type NativeChatActionCardHold
} from '#shared/native-chat/transcript/turns/native-chat-action-cards'
import { nativeChatTurnMembership } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import {
  nativeChatRowsInDrawOrder,
  nativeChatRevisedRowsInDrawOrder
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-grouping'
import {
  projectionBesideStreamedText,
  rowsBesideStreamedText
} from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'

export type NativeChatTurnRows = {
  messages: readonly NativeChatMessage[]
  /** Each drawn row's turn, by index into `messages`. */
  turnKeys: readonly (string | undefined)[]
  liveTurnKey: string | undefined
  /** The live turn, when only its tail is loaded (`NativeChatTurnMembership.partialTurnKey`). */
  partialTurnKey?: string
  unresolvedRowIds?: ReadonlySet<string>
  /** `messages` as of their last change other than a streaming reply's text; scans that read
   *  no reply text (turn diffs, opened pull requests) hold across live windows. */
  structureMessages?: readonly NativeChatMessage[]
  /** Keeps a pressed action card of the live turn in place while the reply goes on. */
  holdActionCard?: (messageId: string) => void
}

/** Resolve row order/live turn/membership once from host scopes or journal order. */
export function useNativeChatTurnMembership(
  messages: readonly NativeChatMessage[],
  journalItems: readonly AgentJournalRenderItem[] | undefined,
  journalSubmissions: readonly AgentJournalSubmission[] | undefined,
  latestTurn?: AgentSessionLatestTurn | null
): NativeChatTurnRows {
  // Membership reads message order and turns, never reply text, so it holds while one streams.
  const structure = projectionBesideStreamedText(messages)
  const items = journalItems && rowsBesideStreamedText(journalItems)
  const [hold, setHold] = useState<NativeChatActionCardHold | null>(null)
  const membership = useMemo(() => {
    const { turnKeys, cardKeys, liveTurnKey, drawOrder, partialTurnKey, unresolvedRowIds } =
      nativeChatTurnMembership(
        structure,
        items ? { items, submissions: journalSubmissions ?? [], latestTurn } : null,
        undefined,
        hold
      )
    const orderedMessages = nativeChatRowsInDrawOrder(structure, drawOrder)
    const orderedCardKeys = nativeChatRowsInDrawOrder(cardKeys ?? turnKeys, drawOrder)
    return {
      drawOrder,
      structureMessages: orderedMessages,
      turnKeys: nativeChatRowsInDrawOrder(turnKeys, drawOrder),
      liveTurnKey,
      unresolvedRowIds,
      holdActionCard: (messageId: string) => {
        const next = nativeChatActionCardHoldAt(orderedMessages, orderedCardKeys, messageId)
        if (next && next.turnKey === liveTurnKey) {
          setHold(next)
        }
      },
      ...(partialTurnKey !== undefined ? { partialTurnKey } : {})
    }
  }, [hold, items, journalSubmissions, latestTurn, structure])
  return useMemo(() => {
    const { drawOrder, ...turns } = membership
    return { ...turns, messages: nativeChatRevisedRowsInDrawOrder(messages, drawOrder) }
  }, [membership, messages])
}
