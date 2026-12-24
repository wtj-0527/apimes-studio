import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  expandEquivalentExecutionHostIds,
  type MergedExecutionHost
} from '../../../../../shared/execution-host/managed-orcad-execution-host'
import { getCheckedHostRows } from '../../../../../shared/workspace-view/workspace-host-visibility'
import { LOCAL_RUNTIME_VALUE } from '../../settings/runtime-environments/catalog/runtime-environment-selection'

type Filter = ExecutionHostId[] | null
export function selectComputer(
  hosts: readonly MergedExecutionHost[],
  id: ExecutionHostId | null,
  actions: {
    setVisibleWorkspaceHostIds: (ids: Filter) => void
    setBotsVisibleHostIds: (ids: Filter) => void
  }
) {
  const ids = id ? expandEquivalentExecutionHostIds(hosts, [id]) : null
  actions.setVisibleWorkspaceHostIds(ids)
  actions.setBotsVisibleHostIds(ids)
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
  if (!rows.length) {
    return 'all'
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
