import { useCallback, useMemo, useState } from 'react'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import {
  nativeChatActionCardHoldAt,
  type NativeChatActionCardHold
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-action-cards'
import { nativeChatRowsInDrawOrder } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-grouping'
import {
  nativeChatTurnMembership,
  type NativeChatTurnJournal
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-membership'
import { noteMobileNativeChatSetupRowsSubset } from '../bot-cards/mobile-native-chat-setup-run'
import { foldBotTurnNotes } from '../projection/mobile-bot-item-note-turns'

const NO_TURN_KEYS: readonly undefined[] = []

/** The rows in the order they draw, with each one's turn. */
export function useMobileNativeChatOrderedRows(
  messages: readonly NativeChatMessage[],
  enabled: boolean,
  turnJournal: NativeChatTurnJournal | null,
  isWorking: boolean
) {
  const [hold, setHold] = useState<NativeChatActionCardHold | null>(null)
  const drawn = useMemo(() => {
    const membership = enabled
      ? nativeChatTurnMembership(messages, turnJournal, undefined, hold)
      : null
    const turnKeys = membership
      ? nativeChatRowsInDrawOrder(membership.turnKeys, membership.drawOrder)
      : NO_TURN_KEYS
    const ordered = membership
      ? nativeChatRowsInDrawOrder(messages, membership.drawOrder)
      : messages
    noteMobileNativeChatSetupRowsSubset(ordered, messages)
    return {
      ordered,
      rows: foldBotTurnNotes(ordered, turnKeys, isWorking ? membership?.liveTurnKey : undefined),
      turnKeys,
      cardKeys: membership?.cardKeys
        ? nativeChatRowsInDrawOrder(membership.cardKeys, membership.drawOrder)
        : turnKeys,
      liveTurnKey: membership?.liveTurnKey,
      partialTurnKey: membership?.partialTurnKey,
      unresolvedRowIds: membership?.unresolvedRowIds
    }
  }, [enabled, hold, isWorking, messages, turnJournal])
  const { ordered, cardKeys, liveTurnKey } = drawn
  /** Keeps a pressed card of the live turn in place while the reply goes on. */
  const holdActionCard = useCallback(
    (id: string) => {
      const next = nativeChatActionCardHoldAt(ordered, cardKeys, id)
      if (next && next.turnKey === liveTurnKey) {
        setHold(next)
      }
    },
    [cardKeys, liveTurnKey, ordered]
  )
  return { ...drawn, holdActionCard }
}
