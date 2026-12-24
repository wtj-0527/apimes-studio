import { useEffect } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  ALL_EXECUTION_HOSTS_SCOPE,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { widenSavedExecutionHostIds } from '../../../../../../shared/execution-host/managed-orcad-execution-host'
import type { SidebarHostOption } from '../controls/sidebar-host-options'
import { useSidebarHostScopeOptions } from '../controls/use-sidebar-host-scope-options'

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

export function SidebarHostOptions({
  children
}: {
  children: (hosts: SidebarHostOption[]) => React.ReactNode
}) {
  const { hostOptions } = useSidebarHostScopeOptions()
  return children(hostOptions)
}

export function SavedHostScopeWidenGate() {
  return (
    <SidebarHostOptions>{(hosts) => <WidenSavedFilters hostOptions={hosts} />}</SidebarHostOptions>
  )
}

/** Merged SSH rows represent two owner IDs; widen saved filters so selecting the row includes both. */
function WidenSavedFilters({ hostOptions }: { hostOptions: SidebarHostOption[] }): null {
  const visibleWorkspaceHostIds = useAppStoreKey('visibleWorkspaceHostIds')
  const workspaceHostScope = useAppStoreKey('workspaceHostScope')
  const agentsVisibleHostIds = useAppStoreKey('agentsVisibleHostIds')
  const botsVisibleHostIds = useAppStoreKey('botsVisibleHostIds')
  const { setVisibleWorkspaceHostIds, setAgentsVisibleHostIds, setBotsVisibleHostIds } =
    getAppStoreState()

  useEffect(() => {
    const sidebarScope: readonly ExecutionHostId[] | null =
      visibleWorkspaceHostIds ??
      (workspaceHostScope === ALL_EXECUTION_HOSTS_SCOPE ? null : [workspaceHostScope])
    const widenedSidebar = widenSavedExecutionHostIds(hostOptions, sidebarScope)
    if (widenedSidebar) {
      setVisibleWorkspaceHostIds(widenedSidebar)
    }
    const widenedAgents = widenSavedExecutionHostIds(hostOptions, agentsVisibleHostIds)
    if (widenedAgents) {
      setAgentsVisibleHostIds(widenedAgents)
    }
    const widenedBots = widenSavedExecutionHostIds(hostOptions, botsVisibleHostIds)
    if (widenedBots) {
      setBotsVisibleHostIds(widenedBots)
    }
  }, [
    agentsVisibleHostIds,
    botsVisibleHostIds,
    hostOptions,
    setAgentsVisibleHostIds,
    setBotsVisibleHostIds,
    setVisibleWorkspaceHostIds,
    visibleWorkspaceHostIds,
    workspaceHostScope
  ])
  return null
}
