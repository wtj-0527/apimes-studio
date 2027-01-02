import { useHomeComputerScope } from './scope/home-computer-scope'
import { useRouteHandoff } from '../navigation/route-handoff'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  replaceEqualDeep,
  useQueries,
  useQueryClient,
  type QueryObserverResult
} from '@tanstack/react-query'
import { warmUpWebShell } from './warm-up-web-shell'
import {
  countAgentsNeedingYouByHost,
  selectAgentsNeedingYou,
  type AgentListInput
} from '../agents/agent-list-rows'
import { useAgentActivityWrites } from '../agents/use-agent-activity-writes'
import { activityBotItemsQuery } from '../activity/activity-bot-items-query'
import { useActivityBotCount } from '../activity/use-activity-bot-items'
import { accountsSnapshotOptions } from '../accounts/accounts-snapshot-stream'
import type { AccountsSnapshot } from '../accounts/accounts-snapshot'
import { HOST_LIST_TARGET, NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { useNow } from '../hooks/use-now'
import { loadHomeOnboardingSteps } from '../onboarding/home-onboarding'
import { mobileOnboardingDestination } from '../onboarding/mobile-onboarding-plan'
import {
  selectConnectableHostProfiles,
  sortHostsByLastConnected,
  sortHostsForDisplay
} from '../host-catalog/host-catalog-selection'
import { followHostCatalog } from '../host-catalog/follow-host-catalog'
import { phoneAccount } from '../account/phone-account'
import { phoneComputers } from '../account/computers/phone-computers'
import {
  useAccountComputersRefresh,
  useReadOnFocus,
  useShown
} from '../account/computers/use-account-computers'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { hostObserverOptions, type HostQuery } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { homeStatsQuery } from '../stats/home-stats-summary-read'
import type { HomeStatsRow } from '../stats/home-stats-total'
import { useHomeBots } from './bots/use-home-bots'
import { useSettledBotsList } from './bots/use-settled-bots-list'
import { useAppInForeground } from './use-app-in-foreground'
import { clearFeedPreviewLayout, recordFeedPreviewLayout } from './feed-preview-layout'
import { projectHomeHostConnections } from './home-host-connection-projection'
import { useCalmHomeHostStates } from './use-calm-home-host-states'
import { useUnreadPairingRetry } from './use-unread-pairing-retry'
import { useHomeStoredCountsRestore } from './use-home-stored-counts-restore'
import { useHomeUnreachableHosts } from './use-home-unreachable-hosts'
import { useMobileHomeHostConnections } from './use-mobile-home-host-connections'
import { useHomeAgentRefetch } from './use-home-agent-refetch'
import { useHomeWorktreeInfo } from './use-home-wsl-agents'

export type MobileHomeData = ReturnType<typeof useMobileHomeData>

// A paired desktop with its client, or none while Home holds no connection to it (disconnected, never opened).
type HomeHost = { hostId: string; client: RpcClient | null }

// Home reads one of each per paired desktop. Reads stay on while a desktop connects: the connected edge
// re-reads them the moment it lands, with no render in between, and a read tried before it is refused at once.
const homeQueryOptions = <TData>(
  query: HostQuery<typeof NO_HOST_LIST_INPUT, TData>,
  host: HomeHost
) => hostObserverOptions(query, host.client, host.hostId, HOST_LIST_TARGET, NO_HOST_LIST_INPUT)

const EMPTY_HOST_CATALOG: HostCatalogEntry[] = []

export function useMobileHomeData() {
  const router = useRouteHandoff()
  const queryClient = useQueryClient()
  // Null until a catalog read succeeds so callers can tell an unauthoritative empty list from zero paired desktops.
  const [loadedHostCatalog, setLoadedHostCatalog] = useState<HostCatalogEntry[] | null>(null)
  const hostCatalog = useShown(loadedHostCatalog) ?? EMPTY_HOST_CATALOG
  const hostCatalogAuthoritative = loadedHostCatalog !== null
  // Until the catalog read lands, an empty list says nothing; a paired user must not see first-run.
  const [hostCatalogLoaded, setHostCatalogLoaded] = useState(false)
  const onboardingCheckedRef = useRef(false)
  // Drives the agent clock and Home's reads; Home stays mounted under other screens.
  const [homeFocused, setHomeFocused] = useState(false)
  useAccountComputersRefresh(homeFocused, hostCatalog.length === 0)
  const hosts = useMemo(() => selectConnectableHostProfiles(hostCatalog), [hostCatalog])
  const connections = useMobileHomeHostConnections(hosts, hostCatalog)
  const { allClients, hostLastConnected, hostStates: rawHostStates } = connections
  const hostConnections = useMemo(() => projectHomeHostConnections(allClients), [allClients])
  // Calm transient drops and background suspension before Home's rows, agents, and Tasks project them.
  const hostStates = useCalmHomeHostStates(rawHostStates, hostLastConnected, hostConnections)
  const allClientsRef = useRef(allClients)
  // Every paired desktop keeps its last counts and totals on Home, connected or not.
  const homeHosts = useMemo((): HomeHost[] => {
    const clients = new Map(allClients.map((entry) => [entry.hostId, entry.client]))
    return hosts.map((host) => ({ hostId: host.id, client: clients.get(host.id) ?? null }))
  }, [hosts, allClients])
  // A read from before the desktop's latest connect, or from an earlier launch, can't vouch for agents or usage.
  const isLive = useCallback(
    (hostId: string, readAt: number): boolean => {
      const connectedAt = hostLastConnected[hostId]
      return connectedAt != null && readAt >= connectedAt
    },
    [hostLastConnected]
  )

  useHomeStoredCountsRestore(queryClient, loadedHostCatalog ?? EMPTY_HOST_CATALOG)

  // A hidden Home reads nothing; coming back reads what went stale meanwhile.
  const worktreeInfo = useHomeWorktreeInfo(homeHosts, isLive, homeFocused, hostStates)
  const statsQueries = useMemo(
    () => homeHosts.map((host) => homeQueryOptions(homeStatsQuery, host)),
    [homeHosts]
  )
  const combineStats = useCallback(
    (results: QueryObserverResult<HomeStatsRow>[]): Record<string, HomeStatsRow> =>
      Object.fromEntries(homeHosts.map(({ hostId }, at) => [hostId, results[at]?.data])),
    [homeHosts]
  )
  const statsByHost = useQueries({
    queries: statsQueries,
    combine: combineStats,
    subscribed: homeFocused
  })
  const accountsQueries = useMemo(
    () => homeHosts.map(({ hostId }) => accountsSnapshotOptions(hostId)),
    [homeHosts]
  )
  // Usage is live: only a snapshot from this connection shows, never a stored or disconnected one.
  const combineAccounts = useCallback(
    (results: QueryObserverResult<AccountsSnapshot | null>[]): Record<string, AccountsSnapshot> => {
      const byHost: Record<string, AccountsSnapshot> = {}
      homeHosts.forEach(({ hostId }, at) => {
        const result = results[at]
        if (
          result?.data &&
          hostStates[hostId] === 'connected' &&
          isLive(hostId, result.dataUpdatedAt)
        ) {
          byHost[hostId] = result.data
        }
      })
      return byHost
    },
    [homeHosts, hostStates, isLive]
  )
  const accountsByHost = useQueries({
    queries: accountsQueries,
    combine: combineAccounts,
    subscribed: homeFocused
  })

  const hasPairedHost = hosts.length > 0
  useEffect(() => {
    if (hasPairedHost) {
      warmUpWebShell()
    }
  }, [hasPairedHost])

  useEffect(() => {
    allClientsRef.current = allClients
  }, [allClients])

  useReadOnFocus(
    useCallback(
      (signInKey) => {
        let stale = false
        let readingSteps = false
        // Revalidate cached bot items on Home focus so unseen relayed count changes refresh on return.
        void queryClient.invalidateQueries({
          queryKey: ['orca'],
          predicate: ({ queryKey }) => queryKey[2] === activityBotItemsQuery.family,
          refetchType: 'none'
        })
        setHomeFocused(true)
        const stopFollowing = followHostCatalog((catalog) => {
          setHostCatalogLoaded(true)
          // A failed read proves nothing about the desktops; keep the ones already shown.
          if (!catalog) {
            return
          }
          // An unchanged list keeps its identity, so focusing Home again redraws nothing.
          setLoadedHostCatalog((previous) =>
            previous === null ? catalog : replaceEqualDeep(previous, catalog)
          )
          if (catalog.length === 0) {
            clearFeedPreviewLayout()
            return
          }
          recordFeedPreviewLayout({ computerCount: catalog.length })
          if (onboardingCheckedRef.current) {
            return
          }
          onboardingCheckedRef.current = true
          readingSteps = true
          void loadHomeOnboardingSteps().then((steps) => {
            readingSteps = false
            if (!stale && steps.length > 0) {
              router.replace(mobileOnboardingDestination(steps))
            }
          })
        })
        return () => {
          stale = true
          stopFollowing()
          // Another sign-in reads again at once, and is to ask for the steps too.
          if (readingSteps && phoneAccount.signInKey() !== signInKey) {
            onboardingCheckedRef.current = false
          }
          setHomeFocused(false)
        }
      },
      [queryClient, router]
    )
  )

  useUnreadPairingRetry(hostCatalog, setLoadedHostCatalog)

  const recentHosts = useMemo(() => sortHostsByLastConnected(hosts), [hosts])
  // One clock for every agent count, so Feed, the Agents badge and each desktop agree.
  const now = useNow(30_000, homeFocused)
  const {
    refreshAgents,
    refreshFeed: refreshHosts,
    refetchWrittenAgents
  } = useHomeAgentRefetch(allClientsRef)
  const refreshFeed = useCallback(async () => {
    await Promise.all([refreshHosts(), phoneComputers.refresh()])
  }, [refreshHosts])
  const agentActivity = useAgentActivityWrites(allClients, refetchWrittenAgents)
  const { pendingActivity } = agentActivity
  const { autoConnectHostIds, hostAttempts } = connections
  const unreachableHosts = useHomeUnreachableHosts(
    hosts,
    { autoConnectHostIds, hostAttempts, hostConnections, hostLastConnected, hostStates },
    now
  )
  const displayStates = useMemo(
    () => ({
      ...Object.fromEntries(autoConnectHostIds.map((id) => [id, 'connecting' as const])),
      ...hostStates
    }),
    [autoConnectHostIds, hostStates]
  )
  const sortedHosts = useMemo(
    () => sortHostsForDisplay(hosts, displayStates, unreachableHosts),
    [hosts, displayStates, unreachableHosts]
  )
  const sortedHostCatalog = useMemo(
    () => sortHostsForDisplay(hostCatalog, displayStates, unreachableHosts),
    [hostCatalog, displayStates, unreachableHosts]
  )
  const agentList = useMemo<AgentListInput>(
    () => ({
      hosts: sortedHosts,
      hostStates,
      worktreeInfo,
      now,
      pendingActivity
    }),
    [sortedHosts, hostStates, worktreeInfo, now, pendingActivity]
  )
  const agentsNeedingYou = useMemo(() => selectAgentsNeedingYou(agentList), [agentList])
  const needsYouByHost = useMemo(
    () => countAgentsNeedingYouByHost(agentsNeedingYou),
    [agentsNeedingYou]
  )
  const connectedHosts = useMemo(
    () => sortedHosts.filter((host) => hostStates[host.id] === 'connected'),
    [sortedHosts, hostStates]
  )
  // A desktop still dialing may yet connect; one Home never dials or gave up on won't.
  const hostsConnecting = hosts.some(
    (host) => hostStates[host.id] !== 'connected' && !unreachableHosts.has(host.id)
  )
  const pairedHostIds = useMemo(() => hostCatalog.map((host) => host.id), [hostCatalog])
  const computerScope = useHomeComputerScope({
    pairedHostIds,
    catalogAuthoritative: hostCatalogAuthoritative
  })
  const bots = useHomeBots({
    computerScope,
    homeHosts,
    hosts: recentHosts,
    displayHosts: sortedHosts,
    hostStates,
    unreachableHosts,
    worktreeInfo,
    now,
    subscribed: homeFocused
  })

  const activityNeedsYou =
    agentsNeedingYou.length + useActivityBotCount(bots.rows, allClients, homeFocused, now)
  const watching = useAppInForeground(homeFocused)
  const liveBotsList = useMemo(() => ({ bots, activityNeedsYou }), [bots, activityNeedsYou])
  const settledBotsList = useSettledBotsList({
    current: liveBotsList,
    scope: bots.scope,
    settled: hostCatalogLoaded && bots.settled,
    loading: false,
    watching
  })

  return {
    ...connections,
    computerScope,
    hostStates,
    activityNeedsYou: settledBotsList?.activityNeedsYou ?? 0,
    /** The Bots tab's badge. */
    botsNeedingYou: settledBotsList?.bots.needsYou ?? 0,
    /** What the Bots tab lists; `bots` itself is always the live answer. */
    botsList: settledBotsList?.bots ?? bots,
    botsListReady: settledBotsList !== null,
    accountsByHost,
    applyAgentActivity: agentActivity.apply,
    bots,
    agentList,
    agentsNeedingYou,
    connectedHosts,
    hostCatalog,
    hostCatalogAuthoritative,
    hostCatalogLoaded,
    hostConnections,
    homeFocused,
    hostsConnecting,
    needsYouByHost,
    refreshAgents,
    refreshFeed,
    router,
    setHostCatalog: setLoadedHostCatalog,
    recentHosts,
    sortedHostCatalog,
    sortedHosts,
    statsByHost,
    unreachableHosts,
    worktreeInfo
  }
}
