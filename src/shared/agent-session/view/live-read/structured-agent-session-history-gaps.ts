import { readAgentJournalTurn } from '../../lifecycle/records/agent-session-turn-record'
import { agentSessionHasOlderTranscript } from '../../conversation-context/agent-session-context-clear'
import type { AgentJournalCursor } from '../../journal/agent-session-journal-identity'
import type { AgentJournalRenderItem } from '../../journal/agent-session-journal-types'
import type { AgentSessionHistoryPage } from '../../agent-session-wire'
import { agentJournalSubmissionKey } from '../../journal/agent-session-journal-item-key'
import { agentSessionHostStatusBody } from '../agent-session-host-status-rows'
import { mergeItems } from '../structured-agent-session-history-state'
import {
  MAX_RETAINED_ITEMS,
  MAX_RETAINED_OWN_ITEMS,
  mergeSubmissions,
  ownItemCount
} from '../structured-agent-session-item-retention'
import { foldStructuredAgentSubagentRosterPage } from '../structured-agent-session-subagent-roster'
import { admitsAgentSessionBatch } from './structured-agent-session-batch-admission'
import type { StructuredAgentSessionState } from './structured-agent-session-reducer'

/** Rows strictly between two sequences that a snapshot skipped over, or that may have changed since. */
export type StructuredAgentSessionHistoryGap = {
  after: number
  before: number
  /** False when the rows are held but were still changing when contact was lost. */
  missing: boolean
}

/** Rows whose body the host may have revised while this client was away. */
function mayHaveChanged({ body }: AgentJournalRenderItem): boolean {
  return (
    ('state' in body && body.state === 'running') ||
    ('resolution' in body && body.resolution.state === 'pending') ||
    readAgentJournalTurn(body)?.state === 'running'
  )
}

/** A catch-up snapshot holds only the newest rows. Keeps the older ones a reader paged in, and
 *  records what lies unread between; null when the snapshot must replace the window. */
export function keepHistoryBehindSnapshot(
  state: StructuredAgentSessionState,
  replaced: StructuredAgentSessionState,
  page: AgentSessionHistoryPage
): StructuredAgentSessionState | null {
  const head = replaced.items[0]?.sequence
  if (
    head === undefined ||
    !state.cursor ||
    !replaced.hasOlder ||
    state.epoch !== replaced.epoch ||
    state.cursor.epoch !== state.epoch
  ) {
    return null
  }
  // A rejected send's row moves to its rejection, so a row the snapshot lists is only the snapshot's.
  const listed = new Set(replaced.items.map((item) => item.itemId))
  const older = state.items.filter((item) => item.sequence < head && !listed.has(item.itemId))
  if (older.length === 0) {
    return null
  }
  const undecided = new Set(
    state.submissions
      .filter((send) => send.dispatchState === 'pending' || send.dispatchState === 'unknown')
      .map((send) => agentJournalSubmissionKey(send.clientMessageId))
  )
  const held = state.cursor.sequence
  const gaps = (state.historyGaps ?? [])
    .filter((gap) => gap.after < head - 1)
    .map((gap) => (gap.before > head ? { ...gap, before: head } : gap))
  for (const item of older) {
    if (
      (mayHaveChanged(item) || undecided.has(item.itemId)) &&
      !gaps.some((gap) => gap.after === item.sequence - 1)
    ) {
      gaps.push({ after: item.sequence - 1, before: item.sequence + 1, missing: false })
    }
  }
  if (held < head - 1) {
    gaps.push({ after: held, before: head, missing: true })
  }
  const items = [...older, ...replaced.items]
  return {
    ...replaced,
    items,
    submissions: mergeSubmissions(state.submissions, replaced.submissions, items),
    subagentRoster: foldStructuredAgentSubagentRosterPage(state.subagentRoster, page),
    hasOlder: agentSessionHasOlderTranscript(items, state.hasOlder),
    ...retainedLimits(state, items),
    ...(gaps.length > 0 ? { historyGaps: gaps } : {})
  }
}

function retainedLimits(
  state: StructuredAgentSessionState,
  items: readonly AgentJournalRenderItem[]
): Pick<StructuredAgentSessionState, 'retainedOwnItemLimit' | 'retainedItemCap'> {
  return {
    retainedOwnItemLimit: Math.max(
      MAX_RETAINED_OWN_ITEMS,
      state.retainedOwnItemLimit,
      ownItemCount(items)
    ),
    retainedItemCap: Math.max(MAX_RETAINED_ITEMS, state.retainedItemCap, items.length)
  }
}

/** The bounded `before` read for the newest gap. */
export function nextHistoryGapRead(
  state: StructuredAgentSessionState
): { gap: StructuredAgentSessionHistoryGap; cursor: AgentJournalCursor; from: number } | null {
  const gap = state.historyGaps?.at(-1)
  return gap && state.epoch
    ? {
        gap,
        cursor: { epoch: state.epoch, sequence: gap.before },
        from: gap.after + 1
      }
    : null
}

/** Lands one page of a gap. The host's rows are the whole truth for the span they cover, so held
 *  rows it no longer lists there are dropped. */
export function fillHistoryGap(
  state: StructuredAgentSessionState,
  gap: StructuredAgentSessionHistoryGap,
  page: AgentSessionHistoryPage
): StructuredAgentSessionState {
  const at = state.historyGaps?.findIndex(
    (held) => held.after === gap.after && held.before === gap.before
  )
  if (at === undefined || at === -1 || page.epoch !== state.epoch) {
    return state
  }
  const oldest = page.items[0]?.sequence
  const done = oldest === undefined || oldest <= gap.after + 1
  const floor = done ? gap.after + 1 : oldest
  const listed = new Set(page.items.map((item) => item.itemId))
  const dropped = state.items
    .filter(
      (item) => item.sequence >= floor && item.sequence < gap.before && !listed.has(item.itemId)
    )
    .map((item) => item.itemId)
  const order =
    page.liveCursor && !admitsAgentSessionBatch(state, page.liveCursor) ? 'stale' : 'current'
  const items = mergeItems(state.items, page.items, dropped, order)
  const historyGaps = state.historyGaps!.flatMap((held, index) =>
    index !== at ? [held] : done ? [] : [{ ...held, before: floor }]
  )
  return {
    ...state,
    items,
    submissions: mergeSubmissions(state.submissions, page.submissions, items, order),
    subagentRoster: foldStructuredAgentSubagentRosterPage(state.subagentRoster, page),
    hasOlder: agentSessionHasOlderTranscript(items, state.hasOlder),
    ...retainedLimits(state, items),
    historyGaps: historyGaps.length > 0 ? historyGaps : undefined
  }
}

/** Gaps whose older side was trimmed away are ordinary older history again. */
export function historyGapsWithin(
  gaps: StructuredAgentSessionState['historyGaps'],
  items: readonly AgentJournalRenderItem[]
): StructuredAgentSessionState['historyGaps'] {
  const head = items[0]?.sequence
  const kept = gaps?.filter((gap) => head !== undefined && gap.before > head)
  return kept?.length ? (kept.length === gaps!.length ? gaps : kept) : undefined
}

/** The rows after the newest unread stretch: the part a stored copy can page back from. */
export function itemsAfterHistoryGaps(
  state: Pick<StructuredAgentSessionState, 'items' | 'historyGaps'>
): AgentJournalRenderItem[] {
  const from = Math.max(
    0,
    ...(state.historyGaps ?? []).flatMap((gap) => (gap.missing ? [gap.before] : []))
  )
  return from === 0 ? state.items : state.items.filter((item) => item.sequence >= from)
}

/** Marks each unread stretch, so the rows around it never read as one continuous conversation. */
export function withHistoryGapRows(
  items: readonly AgentJournalRenderItem[],
  gaps: StructuredAgentSessionState['historyGaps']
): readonly AgentJournalRenderItem[] {
  const missing = gaps?.filter((gap) => gap.missing) ?? []
  if (missing.length === 0) {
    return items
  }
  const rows = [...items]
  for (const gap of missing) {
    const at = rows.findIndex((item) => item.sequence >= gap.before)
    // At the very top the list header already says earlier messages are still loading.
    if (at > 0) {
      rows.splice(at, 0, {
        itemId: `history-gap:${gap.after}`,
        revision: 1,
        sequence: gap.before,
        observedAt: rows[at]!.observedAt,
        body: agentSessionHostStatusBody('history-gap')
      })
    }
  }
  return rows
}
