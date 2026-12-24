import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { lastVerifiedRuntimeStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { useDesktopAccess } from './desktop-access'
import { computerName } from './computer-display'

export function useComputerDevices() {
  const { devices } = useDesktopAccess()
  const environments = useAppStoreKey('runtimeEnvironments')
  const settings = useAppStoreKey('settings')
  const statuses = useRuntimeStatusByEnvironmentId()
  return useMemo(() => {
    const names = new Map(environments.map((e) => [e.id, e.name]))
    const overrides = getHostDisplayLabelOverrides(settings)
    return (devices ?? [])
      .filter((d) => d.environmentId)
      .map((d) => {
        const id = d.environmentId!
        return {
          ...d,
          name:
            overrides.get(toRuntimeExecutionHostId(id)) ??
            computerName(
              names.get(id) ?? d.name,
              lastVerifiedRuntimeStatus(statuses.get(id))?.machineName,
              d.name
            )
        }
      })
  }, [devices, environments, settings, statuses])
}
