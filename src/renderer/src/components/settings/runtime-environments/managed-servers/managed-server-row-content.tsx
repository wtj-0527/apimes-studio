import { ArrowUpCircle, RefreshCw, RotateCcw, Wrench } from 'lucide-react'
import {
  orcadManagedStatusOffersUpdate,
  type OrcadManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import { isSshUserDisconnectedMessage } from '#shared/remote-runtime/ssh/ssh-user-disconnect-message'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import { Button } from '../../../ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../../ui/dropdown-menu'
import {
  forceUpdateMessage,
  managedServerOutcomeLabel,
  migrationPhaseLabel,
  recoveryLabel,
  terminalCensusLabel
} from '@/runtime/hosts/updates/managed-server-copy'
import { useServerUnsavedTextsLabel } from '../../../sidebar/host-lifecycle/use-server-unsaved-texts-label'
import type { ManagedServerLifecycle } from './use-managed-server-lifecycle'

// Unloaded status means unknown; only loaded evidence can claim Not running.
export function managedServerVersionLabel(
  status: OrcadManagedRuntimeStatus | null,
  statusError: string | null,
  t: Translate = translate
): string {
  if (status) {
    return (
      status.activeAppVersion ??
      status.activeVersion ??
      t('auto.components.settings.managedServers.row.notRunning', 'Not running')
    )
  }
  return statusError
    ? t('auto.components.settings.managedServers.row.statusUnknown', 'Status unknown')
    : t('auto.components.settings.managedServers.row.checking', 'Checking…')
}

/** The status read's failure; a host the user disconnected has none. */
export function getManagedServerStatusProblem({
  statusError
}: Pick<ManagedServerLifecycle, 'statusError'>): string | null {
  return statusError && !isSshUserDisconnectedMessage(statusError) ? statusError : null
}

export function getManagedServerSummary(
  lifecycle: ManagedServerLifecycle,
  t: Translate = translate
): string | null {
  const { status, recovery } = lifecycle
  if (recovery) {
    return recoveryLabel(recovery, t)
  }
  if (status?.migration) {
    return t('auto.components.settings.managedServers.row.migration', 'Migration: {{phase}}', {
      phase: migrationPhaseLabel(status.migration.phase, t)
    })
  }
  if (status?.deferredUpdate) {
    return t(
      'auto.components.settings.managedServers.row.deferredVersion',
      'Update to {{version}} deferred.',
      { version: status.deferredUpdate.candidateVersion }
    )
  }
  return null
}

export function ManagedServerDetailLines({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element {
  const t = useTranslate()
  const { status, statusError, recovery } = lifecycle
  const statusProblem = getManagedServerStatusProblem(lifecycle)
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p>
        {t(
          'auto.components.settings.managedServers.row.orcaVersion',
          'Orca on this host: {{version}}',
          {
            version: managedServerVersionLabel(status, statusError, t)
          }
        )}
      </p>
      {statusProblem ? <p className="text-destructive">{statusProblem}</p> : null}
      {status ? (
        <>
          <p>{terminalCensusLabel(status.terminals, t)}</p>
          {recovery ? <p>{recoveryLabel(recovery, t)}</p> : null}
          {status.migration ? (
            <p>
              {t('auto.components.settings.managedServers.row.migration', 'Migration: {{phase}}', {
                phase: migrationPhaseLabel(status.migration.phase, t)
              })}
            </p>
          ) : null}
          {status.deferredUpdate ? (
            <p className="wrap-anywhere">
              {t(
                'auto.components.settings.managedServers.row.deferredVersion',
                'Update to {{version}} deferred.',
                { version: status.deferredUpdate.candidateVersion }
              )}{' '}
              {managedServerOutcomeLabel(status.deferredUpdate, t)}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

// Recovery takes the row's primary slot ahead of Connect/Retry.
export function managedServerHasPrimaryAction(lifecycle: ManagedServerLifecycle): boolean {
  const { recovery } = lifecycle
  return (
    recovery !== null && (recovery.operation === 'decommission' || !lifecycle.confirmingRestore)
  )
}

// The updates dialog offers the same Update through orcadManagedStatusOffersUpdate.
export function managedServerHasUpdateAction(lifecycle: ManagedServerLifecycle): boolean {
  const { status, statusError } = lifecycle
  return (
    statusError === null &&
    status !== null &&
    !lifecycle.confirmingForceUpdate &&
    !lifecycle.confirmingRestore &&
    orcadManagedStatusOffersUpdate(status)
  )
}

/** Recovery takes the row's primary slot; Cancel stop wins while a stop is half done. */
export function ManagedServerPrimaryAction({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element | null {
  const t = useTranslate()
  const { recovery, busy, run } = lifecycle
  if (!recovery || !managedServerHasPrimaryAction(lifecycle)) {
    return null
  }
  const cancelStop = recovery.operation === 'decommission'
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={busy !== null}
      onClick={() => void run(cancelStop ? 'cancelStop' : 'recover')}
    >
      {busy === 'recover' || busy === 'cancelStop' ? <LoadingSpinner className="size-3" /> : null}
      {cancelStop
        ? t('auto.components.settings.managedServers.row.cancelStop', 'Cancel stop')
        : t('auto.components.settings.managedServers.row.recover', 'Recover')}
    </Button>
  )
}

export function ManagedServerUpdateAction({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element | null {
  const t = useTranslate()
  const { busy, run } = lifecycle
  if (!managedServerHasUpdateAction(lifecycle)) {
    return null
  }
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={busy !== null}
      onClick={() => void run('update')}
    >
      {busy === 'update' || busy === 'forceUpdate' ? <LoadingSpinner className="size-3" /> : null}
      {t('auto.components.settings.RuntimeEnvironmentsPane.updateServer', 'Update')}
    </Button>
  )
}

export function ConfirmStrip({
  message,
  confirmLabel,
  keepLabel,
  disabled,
  tone = 'destructive',
  removedServerId,
  onConfirm,
  onKeep
}: {
  message: string | null
  confirmLabel: string
  keepLabel: string
  disabled: boolean
  tone?: 'destructive' | 'default'
  /** Set when confirming removes this server, and with it the unsaved texts of its files. */
  removedServerId?: string
  onConfirm: () => void
  onKeep: () => void
}): React.JSX.Element {
  const unsavedTexts = useServerUnsavedTextsLabel(removedServerId)
  const text = [message, unsavedTexts].filter(Boolean).join(' ')
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
      {text ? <p className="min-w-0 flex-1 text-xs text-muted-foreground">{text}</p> : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button type="button" size="xs" variant="ghost" onClick={onKeep}>
          {keepLabel}
        </Button>
        <Button type="button" size="xs" variant={tone} disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}

export function managedServerHasConfirmation(lifecycle: ManagedServerLifecycle): boolean {
  return (
    lifecycle.confirmingForceUpdate !== null ||
    (lifecycle.recovery !== null && lifecycle.confirmingRestore)
  )
}

export function ManagedServerConfirmations({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element | null {
  const t = useTranslate()
  const { recovery, busy, run } = lifecycle
  const disabled = busy !== null
  const forceUpdate = lifecycle.confirmingForceUpdate
  if (forceUpdate) {
    return (
      <ConfirmStrip
        message={forceUpdateMessage(t, forceUpdate)}
        confirmLabel={t(
          'auto.components.settings.managedServers.row.updateAnyway',
          'Update anyway'
        )}
        keepLabel={t('auto.components.settings.managedServers.row.notNow', 'Not now')}
        disabled={disabled}
        tone="default"
        onConfirm={() => void run('forceUpdate')}
        onKeep={() => lifecycle.setConfirmingForceUpdate(null)}
      />
    )
  }
  if (recovery && lifecycle.confirmingRestore) {
    return (
      <ConfirmStrip
        message={recoveryLabel(recovery, t)}
        confirmLabel={t(
          'auto.components.settings.managedServers.row.confirmRestore',
          'Restore snapshot and restart'
        )}
        keepLabel={t('auto.components.settings.managedServers.row.keepState', 'Keep state')}
        disabled={disabled}
        onConfirm={() => {
          lifecycle.setConfirmingRestore(false)
          void run('restoreSnapshot')
        }}
        onKeep={() => lifecycle.setConfirmingRestore(false)}
      />
    )
  }
  return null
}

export function ManagedServerMenuItems({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element {
  const t = useTranslate()
  const { status, recovery, busy, run } = lifecycle
  const disabled = busy !== null
  return (
    <>
      <DropdownMenuItem disabled={disabled} onSelect={() => void lifecycle.loadStatus()}>
        <RefreshCw />
        {t('auto.components.settings.managedServers.row.refresh', 'Refresh status')}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={disabled} onSelect={() => void run('update')}>
        <ArrowUpCircle />
        {t(
          'auto.components.settings.managedServers.row.updateService',
          'Update background service'
        )}
      </DropdownMenuItem>
      {status?.rollbackAvailable ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => void run('rollback')}>
          <RotateCcw />
          {t('auto.components.settings.managedServers.row.rollback', 'Roll back')}
        </DropdownMenuItem>
      ) : null}
      {/* Cancel stop owns the primary slot during decommission; keep Recover in the menu. */}
      {recovery?.operation === 'decommission' ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => void run('recover')}>
          <Wrench />
          {t('auto.components.settings.managedServers.row.recover', 'Recover')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
    </>
  )
}
