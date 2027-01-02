import { useEffect, useMemo, useState } from 'react'
import { useWindowDimensions } from 'react-native'
import type { AgentListView } from '../agents/agent-list-model'
import { loadAgentListView } from '../agents/agent-list-preferences'
import {
  useDelayedReveal,
  useLatch,
  usePreviewLayout,
  type FeedRowsLayout
} from './feed-preview-layout'
import type { HomeBotRow } from './bots/home-bot-rows'
import { sharedHomeThreads } from './bots/shared-home-chats'
import type { feedReplies } from './feed-replies'
import { ACTIVE_ROWS_SHOWN, homeThreads } from './home-threads'
import { FeedSkeletonRows } from './tabs/FeedSkeletonRows'
import { useWhileActive } from './tabs/use-while-active'
import { useHomeAgentsPending } from './use-home-agents-pending'
import type { MobileHomeData } from './use-mobile-home-data'

// What a first launch keeps room for, before any shape was recorded.
const FIRST_RECENT_ROWS = 3

/** Home's chats at work and lately moved, from the reads Sessions already holds, and their placeholders. */
export function useHomeThreads(
  data: MobileHomeData,
  options: {
    active: boolean
    hostFilter: string | null
    botRows: readonly HomeBotRow[]
    replies: ReturnType<typeof feedReplies>
  }
) {
  const { active, hostFilter, replies, botRows } = options
  const showWorkers = useSessionsShowsWorkers(active)
  const agentList = useWhileActive(data.agentList, active)
  const { unreachableHosts } = data
  const threads = useMemo(
    () =>
      homeThreads(agentList, {
        showWorkers: showWorkers ?? false,
        hostFilter,
        unreachableHosts,
        replies,
        shared: sharedHomeThreads(botRows)
      }),
    [agentList, showWorkers, hostFilter, unreachableHosts, replies, botRows]
  )
  const agentsPending = useHomeAgentsPending(
    data.agentList,
    data.autoConnectHostIds,
    data.hostAttempts,
    unreachableHosts,
    data.hostCatalogLoaded
  )
  const pending = !useLatch(data.hostCatalogLoaded && showWorkers !== null && !agentsPending)
  const revealed = useDelayedReveal(pending && active)
  const preview = usePreviewLayout(revealed)
  const activePlaceholder = usePlaceholder(preview.active, 0, {
    filled: Math.min(threads.active.length, ACTIVE_ROWS_SHOWN),
    pending,
    revealed,
    pulse: revealed && active
  })
  const recentPlaceholder = usePlaceholder(preview.recent, FIRST_RECENT_ROWS, {
    filled: threads.recent.length,
    pending,
    revealed,
    pulse: revealed && active
  })
  return {
    active: {
      rows: threads.active,
      placeholder: activePlaceholder,
      hasRows: threads.active.length > 0 || activePlaceholder !== null
    },
    recent: {
      rows: threads.recent,
      placeholder: recentPlaceholder,
      hasRows: threads.recent.length > 0 || recentPlaceholder !== null
    },
    nameDesktop: threads.nameDesktop,
    anyLive: threads.anyLive,
    pending,
    // As Sessions: a computer still dialing, or connected with its first read out, may yet have chats.
    awaiting:
      !threads.anyLive &&
      data.sortedHosts.some(
        (host) =>
          (hostFilter === null || host.id === hostFilter) &&
          (data.hostStates[host.id] === 'connected'
            ? !data.worktreeInfo[host.id]?.catalogUnavailable
            : !unreachableHosts.has(host.id))
      )
  }
}

/** Sessions' Show workers choice, read again each time Home shows; null until the first read. */
function useSessionsShowsWorkers(active: boolean): boolean | null {
  const [view, setView] = useState<AgentListView | null>(null)
  useEffect(() => {
    if (!active) {
      return undefined
    }
    let stale = false
    void loadAgentListView().then((stored) => {
      if (!stale) {
        setView(stored)
      }
    })
    return () => {
      stale = true
    }
  }, [active])
  return view && view.showWorkers
}

function usePlaceholder(
  last: FeedRowsLayout | undefined,
  firstRows: number,
  state: { filled: number; pending: boolean; revealed: boolean; pulse: boolean }
) {
  const { width, fontScale } = useWindowDimensions()
  const { filled, pending, revealed, pulse } = state
  return useMemo(() => {
    const fits = last?.width === width && last.fontScale === fontScale
    const heights = fits
      ? last.heights
      : // A Sessions row: two lines of text that grow with the font, and its padding.
        Array.from({ length: last?.count ?? firstRows }, () => 20 + 40 * fontScale)
    const missing = heights.slice(filled)
    return pending && missing.length > 0 ? (
      <FeedSkeletonRows
        kind="active"
        heights={missing}
        card={filled === 0}
        revealed={revealed}
        pulse={pulse}
      />
    ) : null
  }, [last, firstRows, width, fontScale, filled, pending, revealed, pulse])
}
