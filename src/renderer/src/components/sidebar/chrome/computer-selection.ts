import type { AutomationHostFilter } from '../../../../../shared/automations/ownership/automation-host-filter'
import {
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  pickerExecutionHosts,
  expandEquivalentExecutionHostIds,
  type MergedExecutionHost
} from '../../../../../shared/execution-host/managed-orcad-execution-host'
import { getCheckedHostRows } from '../../../../../shared/workspace-view/workspace-host-visibility'
import { LOCAL_RUNTIME_VALUE } from '../../settings/runtime-environments/catalog/runtime-environment-selection'

export function computerHosts<T extends MergedExecutionHost>(
  hosts: readonly T[],
  environments: readonly { id: string }[],
  repos: readonly { connectionId?: string | null; executionHostId?: string | null }[]
) {
  const allowed = new Set<ExecutionHostId>(['local'])
  for (const env of environments) {
    allowed.add(toRuntimeExecutionHostId(env.id))
  }
  for (const repo of repos) {
    const ssh = repo.connectionId?.trim()
    if (ssh) {
      allowed.add(toSshExecutionHostId(ssh))
    }
    const host = parseExecutionHostId(repo.executionHostId)
    if (host?.kind === 'ssh') {
      allowed.add(host.id)
    }
  }
  return pickerExecutionHosts(hosts).filter(
    (h) => allowed.has(h.id) || h.aliasHostIds?.some((id) => allowed.has(id))
  )
}

export function computerAutomationFilter(id: ExecutionHostId | null): AutomationHostFilter {
  const host = parseExecutionHostId(id)
  if (!host) {
    return { kind: 'all' }
  }
  return {
    kind: 'host',
    host: {
      authority:
        host.kind === 'runtime'
          ? { kind: 'runtime', environmentId: host.environmentId }
          : { kind: 'desktop' },
      selector: host.kind === 'ssh' ? { kind: 'ssh', targetId: host.targetId } : { kind: 'self' }
    }
  }
}
type Filter = ExecutionHostId[] | null
export function selectComputer(
  hosts: readonly MergedExecutionHost[],
  id: ExecutionHostId | null,
  actions: {
    setVisibleWorkspaceHostIds: (ids: Filter) => void
    setAutomationHostFilter: (filter: AutomationHostFilter) => void
    setAgentsVisibleHostIds: (ids: Filter) => void
    setBotsVisibleHostIds: (ids: Filter) => void
  }
) {
  const ids = id ? expandEquivalentExecutionHostIds(hosts, [id]) : null
  actions.setVisibleWorkspaceHostIds(ids)
  actions.setBotsVisibleHostIds(ids)
  actions.setAgentsVisibleHostIds(ids)
  actions.setAutomationHostFilter({ kind: 'all' })
}
export function computerSelection(
  hosts: readonly MergedExecutionHost[],
  projects: Filter,
  bots: Filter
) {
  if (!projects && !bots) {
    return 'all'
  }
  if (!projects || !bots || projects.length !== bots.length) {
    return 'custom'
  }
  const ids = new Set(bots)
  if (projects.some((id) => !ids.has(id))) {
    return 'custom'
  }
  const rows = getCheckedHostRows(hosts, projects)
  for (const row of rows) {
    ids.delete(row.id)
    for (const alias of row.aliasHostIds ?? []) {
      ids.delete(alias)
    }
  }
  if (!rows.length || ids.size) {
    return 'custom'
  }
  if (rows.length > 1) {
    return rows.length
  }
  return rows[0]!.id
}
export function computerDefaultValue(host: MergedExecutionHost) {
  if (host.id === 'local') {
    return LOCAL_RUNTIME_VALUE
  }
  for (const id of [host.id, ...(host.aliasHostIds ?? [])]) {
    const parsed = parseExecutionHostId(id)
    if (parsed?.kind === 'runtime') {
      return parsed.environmentId
    }
  }
  return null
}
