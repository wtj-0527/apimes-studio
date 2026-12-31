import { useRef, useState } from 'react'
import {
  getOrcadSshDeployment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import type { ManagedOrcadPreloadApi } from '../../../../../../preload/api/runtime/managed-orcad-api'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import type { UpdateCheckOptions } from '../../../../../../shared/updater/update-status-types'
import { getRuntimeServerProblemLine, getRuntimeServerRoute } from './runtime-server-row-meta'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import { Button } from '../../../ui/button'
import type { RuntimeHostDetails } from '../catalog/runtime-environment-host-details'
import {
  formatRuntimeEndpointAddress,
  getRuntimeServerStatusIndicator,
  getRuntimeServerVersionText,
  isRemoteServerUpdateInFlight
} from './runtime-server-row-presentation'
import { RuntimeRepairDialog } from '../../../runtime-access/RuntimeRepairDialog'
import { RuntimeServerRowDetails } from './runtime-server-row-details'
import { RuntimeServerRowMenuItems } from './runtime-server-row-menu'
import { useRuntimeServerRowState } from './runtime-server-row-state'
import { ServerListRow, ServerRowTag, type ServerRowStatus } from '../../host-rows/ServerListRow'
import { RuntimeSshAccessControl } from '../ssh-access/RuntimeSshAccessControl'
import { RuntimeSshAccessDialog } from '../ssh-access/runtime-ssh-access-dialog'
import {
  getManagedServerStatusProblem,
  getManagedServerSummary,
  ManagedServerConfirmations,
  ManagedServerDetailLines,
  managedServerHasConfirmation,
  ManagedServerMenuItems,
  managedServerHasPrimaryAction,
  managedServerHasUpdateAction,
  ManagedServerPrimaryAction,
  ManagedServerUpdateAction
} from '../managed-servers/managed-server-row-content'
import type { ManagedServerLifecycle } from '../managed-servers/use-managed-server-lifecycle'
import { openRemoteServerUpdateDialog } from '../updates/RemoteServerUpdateDialog'
import { Laptop } from 'lucide-react'
import { useDesktopFailure } from '../desktop-failure'
import { useRuntimeServersPage } from '../runtime-servers-page-context'
import { useComputerRow } from './computer-row'
import { RuntimeEnvironmentRemoveDialog } from '../catalog/runtime-environment-dialogs'
import { ServerProblemInfo, renderRuntimeServerRowInfo } from './runtime-server-row-info'

const NO_SSH_TARGETS: SshTarget[] = []
const NO_DUPLICATES: readonly string[] = []

type RuntimeServerRowProps = {
  environment: PublicKnownRuntimeEnvironment
  /** Other saved servers with this one's host key: the same machine paired twice. */
  duplicateOfNames?: readonly string[]
  /** Another saved SSH-managed entry manages the same server, so Remove can drop this duplicate. */
  hasManagedSshTwin?: boolean
  details: RuntimeHostDetails | undefined
  isActive: boolean
  remoteUpdate: RemoteServerUpdateEntry | undefined
  remoteServerUpdatesRunning: boolean
  connecting: boolean
  switching: boolean
  disconnecting: boolean
  removing: boolean
  isBusy: boolean
  /** The SSH-access API and hosts; absent where managed servers aren't available (web). */
  sshAccessApi?: Pick<ManagedOrcadPreloadApi, 'linkSshAccess' | 'unlinkSshAccess'> | null
  sshTargets?: SshTarget[]
  managed?: ManagedServerLifecycle | null
  onDisconnect: (environment: PublicKnownRuntimeEnvironment) => void
  onConnect: (environment: PublicKnownRuntimeEnvironment) => Promise<boolean>
  onSwitchLocal?: () => Promise<boolean>
  onRemove: (environment: PublicKnownRuntimeEnvironment, clearDefault?: boolean) => Promise<boolean>
  canClearDefault?: (environment: PublicKnownRuntimeEnvironment) => Promise<boolean>
  onMakeDefault?: (
    environment: PublicKnownRuntimeEnvironment,
    trigger: HTMLButtonElement | null
  ) => void
  onCheckForUpdates?: (options: UpdateCheckOptions, trigger: HTMLButtonElement | null) => void
  onChanged?: () => void
  /** Re-reads SSH hosts; the route dialog lists them. */
  onRefreshSshTargets?: () => void
  /** Re-probes every server; offered when the host answered but Orca didn't. */
  onRecheck?: () => void
  rechecking?: boolean
}

export function RuntimeServerRow({
  environment,
  duplicateOfNames = NO_DUPLICATES,
  hasManagedSshTwin = false,
  details,
  isActive,
  remoteUpdate,
  remoteServerUpdatesRunning,
  connecting,
  switching,
  disconnecting,
  removing,
  isBusy,
  sshAccessApi = null,
  sshTargets = NO_SSH_TARGETS,
  managed = null,
  onDisconnect,
  onConnect,
  onSwitchLocal,
  onRemove,
  canClearDefault,
  onMakeDefault,
  onCheckForUpdates,
  onChanged,
  onRefreshSshTargets,
  onRecheck,
  rechecking = false
}: RuntimeServerRowProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [removeOpen, setRemoveOpen] = useState(false)
  const [clearDefault, setClearDefault] = useState(false)
  const [repairOpen, setRepairOpen] = useState(false)
  const repairTriggerRef = useRef<HTMLButtonElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const [sshDialogOpen, setSshDialogOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const row = useRuntimeServerRowState(environment, details)
  const { desktop } = useRuntimeServersPage()
  const desktopFailure = useDesktopFailure(
    desktop.devices?.find((d) => d.environmentId === environment.id)?.error
  )
  const requestRemove = async (): Promise<void> => {
    setClearDefault(isActive && ((await canClearDefault?.(environment)) ?? false))
    setRemoveOpen(true)
  }
  const actionBusy = connecting || switching || disconnecting || removing
  const repairable = row.repairRoute === 'access-link'
  // Revoked access-link tokens fail every Connect; only Re-pair can restore access.
  const canConnect = !(row.accessRevoked && repairable)
  const updateActionable = remoteUpdate?.phase === 'available' || remoteUpdate?.phase === 'failed'
  const deployment = getOrcadSshDeployment(environment)
  // The backend refuses to remove a solo SSH-managed server; Stop and Forget decommission it.
  const canRemove = !deployment || hasManagedSshTwin
  const sshAccess = environment.sshAccess
  const pendingSshAccess = environment.pendingSshAccessOperation

  // Connected transport with no runtime answer needs a fresh probe.
  const needsRecheck =
    row.connectionState === 'runtime-unavailable' ||
    row.connectionState === 'workspace-window-closed'
  // Recovery wins ahead of Connect/Retry; healthy outdated SSH-managed rows show Update inline.
  const primary: 'managed' | 'repair' | 'connect' | 'recheck' | 'managed-update' | null =
    managed && managedServerHasPrimaryAction(managed)
      ? 'managed'
      : row.accessRevoked && repairable
        ? 'repair'
        : // Do not race the unanswered initial probe with Connect.
          desktopFailure || (!row.isReachable && canConnect && row.connectionState !== 'checking')
          ? 'connect'
          : needsRecheck && onRecheck
            ? 'recheck'
            : managed && managedServerHasUpdateAction(managed)
              ? 'managed-update'
              : null

  const status: ServerRowStatus = getRuntimeServerStatusIndicator(
    {
      connectionState: row.connectionState,
      accessRevoked: row.accessRevoked,
      compatibilityBlocked: row.compatibilityBlocked,
      connecting,
      disconnecting,
      remoteUpdate,
      managedNotRunning: Boolean(managed?.status && !managed.status.activeVersion),
      managedUpdating: managed?.busy === 'update' || managed?.busy === 'forceUpdate'
    },
    t
  )

  const endpoint =
    environment.endpoints.find((entry) => entry.id === environment.preferredEndpointId)?.endpoint ??
    environment.endpoints[0]?.endpoint ??
    null
  const computer = useComputerRow(
    environment,
    endpoint,
    remoteUpdate,
    row.descriptorStatus,
    status.label
  )
  const { paired } = computer
  const sshRoute = getRuntimeServerRoute(environment, sshTargets, t)
  const address = paired ? null : formatRuntimeEndpointAddress(endpoint ?? undefined)
  const problemLine = desktopFailure
    ? { text: desktopFailure, destructive: true }
    : getRuntimeServerProblemLine(
        {
          environment,
          row,
          remoteUpdate: paired && remoteUpdate?.phase === 'manual' ? undefined : remoteUpdate,
          managedStatusError:
            row.connectionState === 'disconnected' || !managed
              ? null
              : getManagedServerStatusProblem(managed),
          managedSummary: managed ? getManagedServerSummary(managed, t) : null,
          managedUpdateAvailable: Boolean(managed?.status?.availableUpdate),
          address,
          duplicateOfNames
        },
        t,
        intlLocale
      )

  const versionText = getRuntimeServerVersionText(
    remoteUpdate,
    managed?.status?.activeAppVersion ??
      managed?.status?.activeVersion ??
      row.descriptorStatus?.appVersion,
    t
  )

  const meta = paired ? (
    <>
      {computer.computerMeta}
      {problemLine ? (
        <p className="wrap-anywhere text-xs text-destructive">
          {row.probeFailed && !desktopFailure
            ? (row.problem ?? problemLine.text)
            : problemLine.text}
        </p>
      ) : null}
    </>
  ) : problemLine ? (
    <ServerProblemInfo
      problemLine={problemLine}
      status={status}
      expanded={expanded}
      setExpanded={setExpanded}
    />
  ) : (
    renderRuntimeServerRowInfo(
      {
        location: sshRoute ?? address,
        versionText,
        remoteUpdate,
        managedUpdateAvailable: Boolean(managed?.status?.availableUpdate)
      },
      t
    )
  )

  const primaryAction =
    primary === 'managed' && managed ? (
      <ManagedServerPrimaryAction lifecycle={managed} />
    ) : primary === 'managed-update' && managed ? (
      <ManagedServerUpdateAction lifecycle={managed} />
    ) : primary === 'repair' ? (
      <Button
        ref={repairTriggerRef}
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setRepairOpen(true)}
        disabled={actionBusy}
      >
        {t('auto.components.settings.RuntimeEnvironmentsPane.repair', 'Re-pair…')}
      </Button>
    ) : primary === 'recheck' ? (
      <Button type="button" variant="ghost" size="xs" onClick={onRecheck} disabled={rechecking}>
        {rechecking ? <LoadingSpinner className="size-3" /> : null}
        {t('auto.components.settings.serverList.retry', 'Retry')}
      </Button>
    ) : primary === 'connect' ? (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => onConnect(environment)}
        disabled={actionBusy || (!desktopFailure && row.connectionState === 'checking')}
      >
        {connecting ? <LoadingSpinner className="size-3" /> : null}
        {t('auto.components.settings.RuntimeEnvironmentsPane.connect', 'Connect')}
      </Button>
    ) : null

  const showSshAccess = sshAccessApi !== null && !deployment && !pendingSshAccess
  const footer =
    pendingSshAccess || expanded || (managed && managedServerHasConfirmation(managed)) ? (
      <>
        {pendingSshAccess && sshAccessApi ? (
          <RuntimeSshAccessControl
            api={sshAccessApi}
            environment={environment}
            targets={sshTargets}
            onChanged={() => onChanged?.()}
          />
        ) : null}
        {managed ? <ManagedServerConfirmations lifecycle={managed} /> : null}
        {expanded && !paired ? (
          <RuntimeServerRowDetails
            endpoint={endpoint}
            details={row.effectiveDetails}
            remoteUpdate={remoteUpdate}
            help={problemLine?.help}
            problem={
              desktopFailure ||
              (row.problem ?? (problemLine?.help ? null : problemLine?.text) ?? null)
            }
            sshRoute={sshRoute}
            unreachable={row.probeFailed}
          >
            {managed ? <ManagedServerDetailLines lifecycle={managed} /> : null}
          </RuntimeServerRowDetails>
        ) : null}
      </>
    ) : null

  return (
    <>
      <ServerListRow
        sectionId={environment.id}
        name={
          deployment
            ? (sshTargets.find((target) => target.id === deployment.sshTargetId)?.label ??
              environment.name)
            : paired
              ? computer.computerTitle
              : row.title
        }
        descriptor={paired ? null : row.hostDescriptorText}
        layout="inline-status"
        chips={
          <>
            {isActive ? (
              <ServerRowTag>
                {t('auto.components.settings.serverList.defaultChip', 'Default')}
              </ServerRowTag>
            ) : null}
            {!deployment && (sshAccess || environment.connectionDependency === 'ssh-tunnel') ? (
              <ServerRowTag>
                {t('auto.components.settings.serverList.sshTunnelChip', 'SSH tunnel')}
              </ServerRowTag>
            ) : null}
          </>
        }
        icon={paired ? <Laptop className="size-4" /> : undefined}
        computerAction={paired ? computer.networkAction : undefined}
        meta={meta}
        status={status}
        primaryAction={paired && primary === 'connect' ? null : primaryAction}
        menuTriggerRef={menuTriggerRef}
        menuItems={
          <RuntimeServerRowMenuItems
            showUpdate={updateActionable && !managed}
            updateDisabled={
              remoteServerUpdatesRunning || isRemoteServerUpdateInFlight(remoteUpdate)
            }
            showConnect={!row.isReachable && canConnect && (paired || primary !== 'connect')}
            showDisconnect={row.canDisconnect || connecting}
            showMakeDefault={Boolean(onMakeDefault) && !isActive}
            sshAccessLinked={showSshAccess ? Boolean(sshAccess) : null}
            detailsExpanded={expanded}
            actionBusy={actionBusy}
            disconnectDisabled={switching || disconnecting || removing}
            isBusy={isBusy || Boolean(managed?.busy)}
            connectDisabled={row.connectionState === 'checking'}
            managedItems={managed ? <ManagedServerMenuItems lifecycle={managed} /> : null}
            onUpdate={() => openRemoteServerUpdateDialog(() => menuTriggerRef.current)}
            onConnect={() => onConnect(environment)}
            onDisconnect={() => onDisconnect(environment)}
            onMakeDefault={() => onMakeDefault?.(environment, menuTriggerRef.current)}
            onCheckForUpdates={
              onCheckForUpdates
                ? (options) => onCheckForUpdates(options, menuTriggerRef.current)
                : undefined
            }
            onSshAccess={() => {
              onRefreshSshTargets?.()
              setSshDialogOpen(true)
            }}
            onToggleDetails={paired ? undefined : () => setExpanded((v) => !v)}
            onRemove={canRemove ? () => void requestRemove() : undefined}
          />
        }
        footer={footer}
      />
      {removeOpen ? (
        <RuntimeEnvironmentRemoveDialog
          environmentId={environment.id}
          name={paired ? computer.computerTitle : environment.name}
          active={isActive}
          clearDefault={clearDefault}
          managed={Boolean(deployment)}
          offline={Boolean(managed?.statusError)}
          serverReplaced={row.serverReplaced}
          onClose={() => setRemoveOpen(false)}
          onSwitchLocal={onSwitchLocal}
          onReconnect={async () => {
            const connected = await onConnect(environment)
            await managed?.loadStatus()
            return connected
          }}
          onRemove={() => onRemove(environment, clearDefault)}
          onManagedRemove={managed?.run}
        />
      ) : null}
      <RuntimeRepairDialog
        open={repairOpen}
        onOpenChange={setRepairOpen}
        environmentId={environment.id}
        name={environment.name}
        onCloseAutoFocus={(event) => {
          const trigger = repairTriggerRef.current ?? menuTriggerRef.current
          if (trigger?.isConnected) {
            event.preventDefault()
            trigger.focus()
          }
        }}
      />
      {showSshAccess && sshAccessApi ? (
        <RuntimeSshAccessDialog
          open={sshDialogOpen}
          api={sshAccessApi}
          environment={environment}
          targets={sshTargets}
          onOpenChange={setSshDialogOpen}
          onChanged={() => onChanged?.()}
        />
      ) : null}
    </>
  )
}
