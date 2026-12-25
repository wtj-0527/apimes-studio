import { useTranslate } from '@/i18n/use-translate'
import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { lastVerifiedRuntimeStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { useDesktopAccess } from './desktop-access'
import { computerName } from './computer-display'

export function useComputerDevices() {
  const t = useTranslate()
  const { devices } = useDesktopAccess()
  const environments = useAppStoreKey('runtimeEnvironments')
  const settings = useAppStoreKey('settings')
  const statuses = useRuntimeStatusByEnvironmentId()
  return useMemo(() => {
    const names = new Map(environments.map((e) => [e.id, e.name]))
    const overrides = getHostDisplayLabelOverrides(settings)
    return (devices ?? []).map((d) => {
      if (!d.environmentId) {
        return { ...d, name: computerName(d.name, d.machineName, undefined, undefined, t) }
      }
      const id = d.environmentId
      const descriptor = lastVerifiedRuntimeStatus(statuses.get(id))
      return {
        ...d,
        name:
          overrides.get(toRuntimeExecutionHostId(id)) ??
          computerName(
            names.get(id) ?? d.name,
            descriptor?.machineName,
            d.name,
            descriptor?.hostPlatform,
            t
          )
      }
    })
  }, [devices, environments, settings, statuses, t])
}
