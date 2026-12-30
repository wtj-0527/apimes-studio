import { useMemo } from 'react'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { nativeChatTurnLastRows } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-action-cards'
import { nativeChatTurnMembership } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-membership'
import {
  nativeChatTurnDiffs,
  nativeChatUnsettledTurnKey,
  type NativeChatTurnDiff
} from '../../../../../../src/shared/native-chat/tools/native-chat-turn-diffs'

type TurnDiffAggregation = {
  diffsByTurn: ReadonlyMap<string, NativeChatTurnDiff>
  /** Each turn's last row, which its diff draws under, above cards that wait on the reader. */
  lastRows: ReadonlyMap<string, string>
}

const NO_TURN_DIFFS: TurnDiffAggregation = { diffsByTurn: new Map(), lastRows: new Map() }

/** Turn diffs by the row they draw under; `drawnDiffs` leaves out the unsettled turn's. */
export function useMobileNativeChatTurnDiffs(
  rows: readonly NativeChatMessage[],
  ordered: readonly NativeChatMessage[],
  structured: boolean,
  shown: boolean,
  turnKeys: readonly (string | undefined)[],
  partialTurnKey: string | undefined,
  {
    liveTurnKey,
    isWorking,
    hostWorking
  }: { liveTurnKey: string | undefined; isWorking: boolean; hostWorking: boolean | undefined }
): {
  turnDiffs: ReadonlyMap<string, NativeChatTurnDiff>
  drawnDiffs: ReadonlyMap<string, NativeChatTurnDiff>
} {
  const aggregation = useMemo((): TurnDiffAggregation => {
    if (!shown) {
      return NO_TURN_DIFFS
    }
    const keys = structured ? turnKeys : nativeChatTurnMembership(rows, null).turnKeys
    const diffsByTurn = nativeChatTurnDiffs(rows, keys, undefined, partialTurnKey)
    const lastRows = new Map<string, string>()
    // Folded questions draw nothing but still sit below the changes, so read the rows unfolded.
    for (const [key, index] of nativeChatTurnLastRows(ordered, keys)) {
      lastRows.set(key, rows[index]!.id)
    }
    return { diffsByTurn, lastRows }
  }, [shown, structured, ordered, partialTurnKey, rows, turnKeys])
  // `isWorking` also covers the queue starting its next send; the host's own answer does not.
  const queueSendsNext = hostWorking === false
  const unsettledTurnKey = nativeChatUnsettledTurnKey(liveTurnKey, isWorking, queueSendsNext)
  return useMemo(() => {
    const { diffsByTurn, lastRows } = aggregation
    const hidesUnsettled = unsettledTurnKey !== undefined && diffsByTurn.has(unsettledTurnKey)
    const turnDiffs = new Map<string, NativeChatTurnDiff>()
    const drawnDiffs = hidesUnsettled ? new Map<string, NativeChatTurnDiff>() : turnDiffs
    for (const [key, rowId] of lastRows) {
      const diff = diffsByTurn.get(key)
      if (diff === undefined) {
        continue
      }
      turnDiffs.set(rowId, diff)
      if (hidesUnsettled && key !== unsettledTurnKey) {
        drawnDiffs.set(rowId, diff)
      }
    }
    return { turnDiffs, drawnDiffs }
  }, [aggregation, unsettledTurnKey])
}
