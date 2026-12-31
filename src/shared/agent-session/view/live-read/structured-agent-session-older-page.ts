import { agentSessionHasOlderTranscript } from '../../conversation-context/agent-session-context-clear'
import { hostClockField, mergeItems } from '../structured-agent-session-history-state'
import { mergeSubmissions, ownItemCount } from '../structured-agent-session-item-retention'
import { foldStructuredAgentSubagentRosterPage } from '../structured-agent-session-subagent-roster'
import { admitsAgentSessionBatch } from './structured-agent-session-batch-admission'
import type {
  StructuredAgentSessionAction,
  StructuredAgentSessionState
} from './structured-agent-session-reducer'

/** Joins a page read above the window; the same state when the window moved from under it. */
export function withOlderStructuredAgentSessionPage(
  state: StructuredAgentSessionState,
  { requestedCursor, page }: Extract<StructuredAgentSessionAction, { type: 'older-page' }>,
  receivedAt: number
): StructuredAgentSessionState {
  if (state.epoch !== requestedCursor.epoch || page.epoch !== requestedCursor.epoch) {
    return state
  }
  const head = state.items[0]
  // Head trim overtook the requested anchor; merging would leave a hole. Caller must retry from the new head.
  if (head && head.sequence > requestedCursor.sequence) {
    return state
  }
  const order =
    page.liveCursor && !admitsAgentSessionBatch(state, page.liveCursor) ? 'stale' : 'current'
  const items = mergeItems(state.items, page.items, page.removedItemIds, order)
  return {
    ...state,
    items,
    retainedOwnItemLimit: Math.max(state.retainedOwnItemLimit, ownItemCount(items)),
    retainedItemCap: Math.max(state.retainedItemCap, items.length),
    subagentRoster: foldStructuredAgentSubagentRosterPage(state.subagentRoster, page),
    submissions: mergeSubmissions(state.submissions, page.submissions, items, order),
    hasOlder: agentSessionHasOlderTranscript(items, page.hasOlder),
    ...hostClockField(page.hostNow, receivedAt, state.hostClock)
  }
}
