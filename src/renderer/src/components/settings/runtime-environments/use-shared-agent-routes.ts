import { useMemo, useSyncExternalStore } from 'react'
import {
  readSharedBotHosts,
  subscribeSharedBotHosts
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { DesktopRoute } from '#shared/apimes/desktop-remote'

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
