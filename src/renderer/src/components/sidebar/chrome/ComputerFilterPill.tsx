import { useMemo } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { RailPageFilterPill } from '../../rail-page/RailPageFilterPill'
import { getManagedOrcadSshTargetId } from '../../../../../shared/execution-host/managed-orcad-execution-host'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { computerHosts, computerSelection, selectComputer } from './computer-selection'
import {
  parseExecutionHostId,
  toSshExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { useThisComputerName } from '../../machine-identity/use-published-machine-name'

export function clearComputerFilter() {
  selectComputer([], null, appStoreActions)
}

export function useComputerFilter(activity = false) {
  const labels = useAppStoreKey('sshTargetLabels')
  const settings = useAppStoreKey('settings')
  const t = useTranslate()
  const repos = useAppStoreKey('repos')
  const environments = useAppStoreKey('runtimeEnvironments')
  const projects = useAppStoreKey('visibleWorkspaceHostIds')
  const bots = useAppStoreKey('botsVisibleHostIds')
  const agents = useAppStoreKey('agentsVisibleHostIds')
  const localName = useThisComputerName()
  return useMemo(() => {
    if (isWebClientLocation() || !projects) {
      return null
    }
    const id = projects.find((value) => value.startsWith('runtime:')) ?? projects[0]
    const parsed = parseExecutionHostId(id)
    if (!parsed || !id) {
      return null
    }
    const env =
      parsed.kind === 'runtime'
        ? environments.find((item) => item.id === parsed.environmentId)
        : undefined
    const ssh = env && getManagedOrcadSshTargetId(env)
    const aliasHostIds =
      ssh && projects.includes(toSshExecutionHostId(ssh)) ? [toSshExecutionHostId(ssh)] : []
    const hosts = computerHosts([{ id, aliasHostIds }], environments, repos)
    if (
      computerSelection(hosts, projects, bots) !== id ||
      (activity && computerSelection(hosts, projects, agents) !== id)
    ) {
      return null
    }
    const name =
      parsed.kind === 'local'
        ? localName || t('computers.local', 'Local')
        : (getHostDisplayLabelOverrides(settings).get(id) ??
          env?.name ??
          (parsed.kind === 'ssh' ? (labels.get(parsed.targetId) ?? parsed.targetId) : id))
    return { id, ids: projects, name, environmentIds: env ? [env.id] : [] }
  }, [projects, bots, agents, activity, localName, labels, settings, environments, repos, t])
}
export function ComputerFilterPill({ activity = false }: { activity?: boolean }) {
  const selected = useComputerFilter(activity)
  const t = useTranslate()
  return selected ? (
    <span className="inline-flex min-w-0 max-w-[30%]">
      <RailPageFilterPill
        value={selected.name}
        removeLabel={t('computers.all', 'All computers')}
        onClear={clearComputerFilter}
      />
    </span>
  ) : null
}
