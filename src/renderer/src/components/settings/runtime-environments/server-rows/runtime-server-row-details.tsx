import { classifyRemotePairingHostname } from '../../../../../../shared/remote-runtime/pairing/remote-pairing-address'
import { joinSentences } from '../../../../../../shared/text/sentence-joining'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import { useTranslate } from '@/i18n/use-translate'
import {
  getHostModelCapabilitySummary,
  getRuntimeCapabilitiesSummary,
  type RuntimeHostDetails
} from '../catalog/runtime-environment-host-details'
import { getRemoteServerManualUpdateHelp } from '../updates/RemoteServerUpdateStatus'

type RuntimeServerRowDetailsProps = {
  endpoint: string | null
  details: RuntimeHostDetails | undefined
  remoteUpdate: RemoteServerUpdateEntry | undefined
  problem: string | null
  help?: string
  sshRoute: string | null
  unreachable: boolean
  children?: React.ReactNode
}

function endpointKind(
  endpoint: string | null
): ReturnType<typeof classifyRemotePairingHostname> | null {
  if (!endpoint) {
    return null
  }
  try {
    return classifyRemotePairingHostname(new URL(endpoint).hostname)
  } catch {
    return null
  }
}

export function RuntimeServerRowDetails({
  endpoint,
  details,
  remoteUpdate,
  problem,
  help,
  sshRoute,
  unreachable,
  children
}: RuntimeServerRowDetailsProps): React.JSX.Element {
  const t = useTranslate()
  const runtimeStatus = details?.runtimeStatus ?? null
  const hostModelSummary = getHostModelCapabilitySummary(runtimeStatus, t)
  const blocked = details?.compatibility?.kind === 'blocked'
  const kind = unreachable ? endpointKind(endpoint) : null
  const lead = unreachable
    ? t('auto.components.settings.serverList.unreachableLead', 'Orca couldn’t reach this server.')
    : remoteUpdate?.phase === 'failed'
      ? t('auto.components.settings.serverList.updateFailedLead', 'The last update didn’t finish.')
      : null
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/30 px-3 py-2.5 text-xs">
      {lead ? <p className="text-foreground">{lead}</p> : null}
      {unreachable ? (
        <p className="text-muted-foreground">
          {joinSentences([
            t(
              'auto.components.settings.serverList.unreachableHint',
              'Check that Orca is running on the server and that this computer can reach its address.'
            ),
            kind === 'tailscale'
              ? t(
                  'auto.components.settings.serverList.tailscaleTip',
                  'This is a Tailscale address, so both computers need to be signed in to the same tailnet.'
                )
              : kind === 'vpn'
                ? t(
                    'auto.components.settings.serverList.vpnTip',
                    'This is a VPN address, such as Tailscale, so both computers need to be on the same VPN.'
                  )
                : kind === 'loopback'
                  ? t(
                      'auto.components.settings.serverList.loopbackTip',
                      'A 127.0.0.1 address works only through an SSH tunnel.'
                    )
                  : ''
          ])}
        </p>
      ) : null}
      {blocked || help ? <p className="text-muted-foreground">{blocked ? problem : help}</p> : null}
      {remoteUpdate?.phase === 'manual' && !blocked ? (
        <p className="text-muted-foreground">{getRemoteServerManualUpdateHelp(remoteUpdate, t)}</p>
      ) : null}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-muted-foreground">
        <dt>{t('auto.components.settings.serverList.address', 'Address')}</dt>
        <dd className="truncate font-mono text-foreground">
          {endpoint ??
            t('auto.components.settings.RuntimeEnvironmentsPane.6ef71985da', 'No endpoint')}
        </dd>
        {sshRoute ? (
          <>
            <dt>{t('auto.components.settings.serverList.route', 'Route')}</dt>
            <dd className="truncate text-foreground">{sshRoute}</dd>
          </>
        ) : null}
        {runtimeStatus ? (
          <>
            <dt>{t('auto.components.settings.serverList.protocol', 'Protocol')}</dt>
            <dd className="truncate text-foreground">
              {runtimeStatus.runtimeProtocolVersion ?? runtimeStatus.protocolVersion ?? 0}
              {runtimeStatus.hostPlatform ? ` · ${runtimeStatus.hostPlatform}` : ''}
            </dd>
            <dt>{t('auto.components.settings.serverList.capabilities', 'Capabilities')}</dt>
            <dd className="truncate text-foreground">
              {getRuntimeCapabilitiesSummary(runtimeStatus, t)}
            </dd>
          </>
        ) : null}
      </dl>
      {hostModelSummary ? <p className="text-muted-foreground">{hostModelSummary}</p> : null}
      {children}
      {problem && !unreachable && !blocked ? (
        <p className="text-muted-foreground [overflow-wrap:anywhere]">{problem}</p>
      ) : null}
    </div>
  )
}
