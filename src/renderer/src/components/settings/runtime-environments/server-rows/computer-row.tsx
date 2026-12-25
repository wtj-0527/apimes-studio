import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getHostSettingOverride } from '../../../../../../shared/execution-host/host-setting-overrides'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { computerVersion, newerTarget, computerName } from '../computer-display'
import { ComputerNetwork } from '../ComputerNetwork'
import { useComputerDevices } from '../use-computer-devices'
import { Network } from 'lucide-react'
import { useState } from 'react'
import { useRuntimeServersPage } from '../runtime-servers-page-context'
import { DesktopRouteLabel } from '../desktop-route-tag'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { DESKTOP_ENDPOINT } from '../../../../../../shared/apimes/desktop-remote'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
export function useComputerRow(
  environment: { id: string; name: string },
  endpoint: string | null,
  remoteUpdate: RemoteServerUpdateEntry | undefined,
  descriptor:
    | { appVersion?: string | null; machineName?: string | null; hostPlatform?: NodeJS.Platform }
    | undefined
    | null,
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
  const current = remoteUpdate?.currentVersion ?? appVersion
  const version = computerVersion(current, t)
  const target =
    remoteUpdate?.phase === 'available' ? newerTarget(current, remoteUpdate.targetVersion) : null
  const computerTitle =
    override ??
    computerName(environment.name, machineName, device?.name, descriptor?.hostPlatform, t)
  const label = t('computers.network', 'Network')
  const computerMeta = (
    <div className="truncate @max-sm/server-row:tracking-tight">
      {version ? (
        <>
          <span className="@max-md/server-row:sr-only">{version}</span>
          <span aria-hidden className="@md/server-row:hidden">
            {current}
          </span>{' '}
          ·{' '}
        </>
      ) : null}
      {device?.route ? (
        <>
          <DesktopRouteLabel route={device.route} /> ·{' '}
        </>
      ) : null}
      {status}
      {target ? (
        <span className="text-status-warning-text">
          {' '}
          <span className="@max-md/server-row:sr-only">
            · {t('computers.update', 'Update available to {{version}}', { version: target })}
          </span>
          <span aria-hidden className="@md/server-row:hidden">
            →{target}
          </span>
        </span>
      ) : null}
    </div>
  )
  const networkAction = (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            onClick={() => setNetwork(true)}
          >
            <Network />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {network ? <RowNetwork onClose={() => setNetwork(false)} /> : null}
    </>
  )
  return { paired, computerTitle, computerMeta, networkAction }
}
function RowNetwork({ onClose }: { onClose: () => void }) {
  return <ComputerNetwork devices={useComputerDevices()} onClose={onClose} />
}
