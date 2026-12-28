import { useMemo, useSyncExternalStore } from 'react'
import { readHostBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import {
  readSharedBotHosts,
  subscribeSharedBotHosts,
  useSharedBotHosts,
  useTeamSharingOffered
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import { botShareUsable } from '#shared/bots/sharing/bot-team-shares'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'

export type SharedAgentRoute = { id: string; name: string; route: DesktopRoute }

/** The agents shared with this account that are connected now, and how each one's owner is reached. */
export function useSharedAgentRoutes(): SharedAgentRoute[] {
  const views = useSyncExternalStore(subscribeSharedBotHosts, readSharedBotHosts)
  return useMemo(
    () =>
      views.flatMap(({ shareId, botName, link, route }) =>
        link === 'live' && route ? [{ id: shareId, name: botName, route }] : []
      ),
    [views]
  )
}

const readSharesOwn = () =>
  readHostBots(LOCAL_EXECUTION_HOST_ID).some((bot) =>
    bot.shares?.some((share) => share.kind === 'account' && botShareUsable(share))
  )

/** Whether this computer shares an agent with a teammate, or uses one that a teammate shares. */
export function useSharesAgents(): boolean {
  const offered = useTeamSharingOffered()
  const sharesOwn = useSyncExternalStore(subscribeToBotChanges, readSharesOwn)
  const usesShared = useSharedBotHosts().length > 0
  return usesShared || (offered && sharesOwn)
}
