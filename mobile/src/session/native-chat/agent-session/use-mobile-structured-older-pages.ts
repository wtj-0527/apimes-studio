import { useCallback, useEffect, useRef } from 'react'
import type { AgentSessionHistoryPage } from '../../../../../src/shared/agent-session/agent-session-wire'
import { isFinalAgentSessionReadRefusal } from '../../../../../src/shared/agent-session/failures/structured-agent-session-read-refusal'
import type { AgentJournalCursor } from '../../../../../src/shared/agent-session/journal/agent-session-journal-identity'
import { isRootAgentJournalItem } from '../../../../../src/shared/agent-session/journal/agent-session-journal-producer'
import { nextHistoryGapRead } from '../../../../../src/shared/agent-session/view/live-read/structured-agent-session-history-gaps'
import {
  oldestStructuredAgentSessionCursor,
  type StructuredAgentSessionAction,
  type StructuredAgentSessionState
} from '../../../../../src/shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import type {
  OlderPagePhase,
  OlderPageReader
} from '../transcript/ingestion/use-mobile-older-page-loader'
import {
  agentSessionReadFailureRefusal,
  callAgentSession
} from './mobile-structured-agent-session-rpc'

export type MobileStructuredEarlierPages = {
  /** Rows are left to read, above the window or in a stretch a reconnect skipped. */
  hasMore: boolean
  olderPages: OlderPagePhase
  loadEarlier: (maxPages?: number) => void
}

/** Reads the rows above the window, and any stretch a reconnect skipped below them. */
export function useMobileStructuredOlderPages(args: {
  client: RpcClient | null
  sessionId: string | null
  sessionKey: string | null
  connected: boolean
  state: StructuredAgentSessionState
  stateRef: { readonly current: StructuredAgentSessionState }
  apply: (action: StructuredAgentSessionAction) => void
  olderPages: OlderPagePhase
  loadOlderPages: (reader: OlderPageReader, maxPages?: number) => void
}): MobileStructuredEarlierPages {
  const { client, sessionId, sessionKey, connected, state, stateRef, apply } = args
  const { olderPages, loadOlderPages } = args
  const readHistory = useCallback(
    async (
      request: { cursor: AgentJournalCursor; limit: number; fromSequence?: number },
      timeoutMs: number
    ): Promise<AgentSessionHistoryPage | 'failed' | 'unavailable'> => {
      if (!client || !sessionId) {
        return 'failed'
      }
      try {
        const result = await callAgentSession(
          client,
          'agentSession.history',
          { sessionId, direction: 'before', ...request },
          timeoutMs
        )
        return result.ok ? result.page : 'failed'
      } catch (error) {
        return isFinalAgentSessionReadRefusal(agentSessionReadFailureRefusal(error))
          ? 'unavailable'
          : 'failed'
      }
    },
    [client, sessionId]
  )

  const fillGap = useCallback(() => {
    loadOlderPages(async ({ timeoutMs, rows, isCurrent }) => {
      const read = nextHistoryGapRead(stateRef.current)
      if (!read) {
        return 'end'
      }
      const page = await readHistory(
        { cursor: read.cursor, fromSequence: read.from, limit: rows },
        timeoutMs
      )
      if (typeof page === 'string') {
        return page
      }
      if (!isCurrent()) {
        return 'end'
      }
      apply({ type: 'gap-page', gap: read.gap, page })
      return 'drew'
    })
  }, [apply, loadOlderPages, readHistory, stateRef])

  const loadEarlier = useCallback(
    (maxPages?: number) => {
      const start = oldestStructuredAgentSessionCursor(stateRef.current)
      if (!stateRef.current.hasOlder && stateRef.current.historyGaps) {
        fillGap()
        return
      }
      if (!client || !sessionId || !sessionKey || !stateRef.current.hasOlder || !start) {
        return
      }
      let cursor = start
      // Track all heads produced during this tap while refs lag commits; any other head proves live trimming and restarts paging from the new boundary.
      let heads = new Set([start.sequence])
      const intact = (): boolean => {
        const head = oldestStructuredAgentSessionCursor(stateRef.current)
        return head?.epoch === cursor.epoch && heads.has(head.sequence)
      }
      loadOlderPages(async ({ timeoutMs, rows, isCurrent }) => {
        if (!intact()) {
          const head = oldestStructuredAgentSessionCursor(stateRef.current)
          if (!head) {
            return 'end'
          }
          cursor = head
          heads = new Set([head.sequence])
        }
        const page = await readHistory({ cursor, limit: rows }, timeoutMs)
        if (!isCurrent()) {
          return 'end'
        }
        if (typeof page === 'string') {
          return page
        }
        if (!intact()) {
          return 'drew-nothing'
        }
        apply({ type: 'older-page', requestedCursor: cursor, page })
        const oldest = page.items[0]
        if (!page.hasOlder) {
          return 'end'
        }
        if (!oldest) {
          // The same cursor would only answer the same again.
          return 'failed'
        }
        heads.add(oldest.sequence)
        cursor = page.window.nextCursor
        // Subagent-only pages add no visible rows; keep paging until the reader has content or history ends.
        return page.items.some(isRootAgentJournalItem) ? 'drew' : 'drew-nothing'
      }, maxPages)
    },
    [apply, client, fillGap, loadOlderPages, readHistory, sessionId, sessionKey, stateRef]
  )

  // Auto-page once per invisible head: subagent-only windows cannot scroll to request earlier history, including byte-capped first pages.
  const drawsNothingFrom =
    state.status === 'ready' && state.hasOlder && !state.items.some(isRootAgentJournalItem)
      ? `${sessionKey}:${state.epoch}:${state.items[0]?.sequence}`
      : null
  const readBackFromRef = useRef<string | null>(null)
  const loadingEarlier = olderPages === 'loading'
  useEffect(() => {
    if (
      drawsNothingFrom === null ||
      loadingEarlier ||
      readBackFromRef.current === drawsNothingFrom
    ) {
      return
    }
    readBackFromRef.current = drawsNothingFrom
    loadEarlier()
  }, [drawsNothingFrom, loadEarlier, loadingEarlier])

  const { historyGaps } = state
  const fillsGap =
    historyGaps !== undefined && connected && state.status === 'ready' && olderPages === 'idle'
  useEffect(() => {
    if (fillsGap) {
      fillGap()
    }
  }, [fillGap, fillsGap, historyGaps])

  return {
    hasMore: (state.hasOlder || historyGaps !== undefined) && olderPages !== 'unavailable',
    olderPages,
    loadEarlier
  }
}
