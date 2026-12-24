import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getHostSettingOverride } from '../../../../../../shared/execution-host/host-setting-overrides'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { computerVersion, newerTarget, computerName } from '../computer-display'
import { ComputerNetwork } from '../ComputerNetwork'
import { useComputerDevices } from '../use-computer-devices'
import { Network } from 'lucide-react'
import { useState } from 'react'
import { useRuntimeServersPage } from '../runtime-servers-page-context'
import { DesktopRouteTag } from '../desktop-route-tag'
import { ServerRowDetailsToggle } from '../../host-rows/ServerListRow'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { DESKTOP_ENDPOINT } from '../../../../../../shared/apimes/desktop-remote'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
export function useComputerRow(
  environment: { id: string; name: string },
  endpoint: string | null,
  remoteUpdate: RemoteServerUpdateEntry | undefined,
  descriptor: { appVersion?: string | null; machineName?: string | null } | undefined | null,
  expanded: boolean,
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>,
  status: string
) {
  const { appVersion, machineName } = descriptor ?? {}
  const t = useTranslate()
  const { desktop } = useRuntimeServersPage()
  const [network, setNetwork] = useState(false)
  const override = useAppStoreKey('settings', (s) =>
    getHostSettingOverride(s, toRuntimeExecutionHostId(environment.id), 'displayLabel')
  )
  const paired = endpoint?.startsWith(DESKTOP_ENDPOINT)
  const device = desktop.devices?.find((d) => d.environmentId === environment.id)
  const version = computerVersion(remoteUpdate?.currentVersion ?? appVersion, t)
  const target =
    remoteUpdate?.phase === 'available'
      ? newerTarget(remoteUpdate.currentVersion, remoteUpdate.targetVersion)
      : null
  const computerTitle = override ?? computerName(environment.name, machineName, device?.name)
  const computerMeta = (
    <>
      <span className="truncate">{version}</span>
      {target ? (
        <span className="shrink-0 text-status-warning-text">
          {t('computers.update', 'Update available to {{version}}', { version: target })}
        </span>
      ) : null}
      {version || target ? (
        <span aria-hidden className="shrink-0">
          ·
        </span>
      ) : null}
      <ServerRowDetailsToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
    </>
  )
  const computerDetails = (problem?: string) => (
    <>
      {network ? <RowNetwork onClose={() => setNetwork(false)} /> : null}
      <div className="flex flex-wrap items-center gap-3 px-2 py-1 text-xs text-muted-foreground">
        {problem ? <span>{version}</span> : null}
        <DesktopRouteTag environmentId={environment.id} />
        <span>{status}</span>
        <Button size="xs" variant="ghost" onClick={() => setNetwork(true)}>
          <Network />
          {t('computers.openNetwork', 'Network…')}
        </Button>
        {problem ? <p className="w-full">{problem}</p> : null}
      </div>
    </>
  )
  return { paired, computerTitle, computerMeta, computerDetails }
}
function RowNetwork({ onClose }: { onClose: () => void }) {
  return <ComputerNetwork devices={useComputerDevices()} onClose={onClose} />
}
