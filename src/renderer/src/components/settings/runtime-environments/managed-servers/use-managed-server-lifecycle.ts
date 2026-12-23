import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  orcadUpdateAnywayConfirmation,
  APIMES_DAEMON_RECOVERY_CHANGED_STATE_CODE,
  type OrcadManagedPastLiveTerminals,
  type OrcadManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ManagedOrcadPreloadApi } from '../../../../../../preload/api/runtime/managed-orcad-api'
import { useMountedRef } from '@/hooks/useMountedRef'
import { managedServerOutcomeLabel } from './managed-server-copy'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/** Update anyway's consent plus the counted terminals its strip names. */
type HeldUpdate = OrcadManagedPastLiveTerminals & { liveTerminals?: number }

export type ManagedServerAction =
  | 'update'
  | 'forceUpdate'
  | 'rollback'
  | 'recover'
  | 'restoreSnapshot'
  | 'stop'
  | 'cancelStop'
  | 'forget'

export type ManagedServerLifecycle = {
  status: OrcadManagedRuntimeStatus | null
  statusError: string | null
  recovery: OrcadManagedRuntimeStatus['recovery']
  busy: ManagedServerAction | 'status' | null
  confirmingRestore: boolean
  /** An Update deferred only by running or uncounted terminals, which Update anyway restarts past. */
  confirmingForceUpdate: HeldUpdate | null
  setConfirmingForceUpdate: (value: HeldUpdate | null) => void
  setConfirmingRestore: (value: boolean) => void
  loadStatus: () => Promise<void>
  run: (action: ManagedServerAction) => Promise<boolean>
}

function outcomeMessage(result: Parameters<typeof managedServerOutcomeLabel>[0]): string | null {
  return result.outcome === 'deferred' ||
    result.outcome === 'refused' ||
    result.outcome === 'failed'
    ? managedServerOutcomeLabel(result)
    : null
}

export function useManagedServerLifecycle({
  api,
  environment,
  onChanged
}: {
  api: ManagedOrcadPreloadApi
  environment: Pick<PublicKnownRuntimeEnvironment, 'id'>
  onChanged: () => void
}): ManagedServerLifecycle {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [status, setStatus] = useState<OrcadManagedRuntimeStatus | null>(null)
  const [statusFailed, setStatusFailed] = useState(false)
  const [busy, setBusy] = useState<ManagedServerAction | 'status' | null>(null)
  const [confirmingRestore, setRestoreConfirmation] = useState(false)
  const [forceUpdateRequest, setForceUpdateRequest] = useState<HeldUpdate | null>(null)
  // Why one choke point: the row shows one confirmation, so opening any closes the rest.
  const openConfirmation = (
    open: 'restore' | 'forceUpdate' | null,
    forceUpdate: HeldUpdate | null = null
  ): void => {
    setRestoreConfirmation(open === 'restore')
    setForceUpdateRequest(open === 'forceUpdate' ? forceUpdate : null)
  }
  const setConfirmingRestore = (value: boolean): void => openConfirmation(value ? 'restore' : null)
  const setConfirmingForceUpdate = (value: HeldUpdate | null): void =>
    openConfirmation(value ? 'forceUpdate' : null, value)
  // Why derived: another desktop's activation, a stop or a migration voids the confirmation.
  const confirmingForceUpdate =
    forceUpdateRequest &&
    status &&
    status.activeVersion === forceUpdateRequest.incumbentVersion &&
    !status.recovery &&
    !status.migration
      ? forceUpdateRequest
      : null

  const loadStatus = useCallback(async () => {
    setBusy('status')
    try {
      const next = await api.getStatus({ selector: environment.id })
      if (mountedRef.current) {
        setStatus(next)
        setStatusFailed(false)
      }
    } catch (error) {
      if (mountedRef.current) {
        console.warn('Server status unavailable', error)
        setStatusFailed(true)
      }
    } finally {
      if (mountedRef.current) {
        setBusy(null)
      }
    }
  }, [api, environment.id, mountedRef])

  // A dialog update attempt lands in the store; reload once it settles, whether updated, already current or held.
  const dialogAttemptRunning = useAppStoreKey(
    'remoteServerUpdates',
    (entries) => entries.get(environment.id)?.phase === 'restarting'
  )
  const wasDialogAttemptRunning = useRef(dialogAttemptRunning)
  useEffect(() => {
    void loadStatus()
  }, [loadStatus])
  useEffect(() => {
    if (!dialogAttemptRunning && wasDialogAttemptRunning.current) {
      void loadStatus()
    }
    wasDialogAttemptRunning.current = dialogAttemptRunning
  }, [loadStatus, dialogAttemptRunning])

  const run = async (action: ManagedServerAction): Promise<boolean> => {
    const pastLiveTerminals = action === 'forceUpdate' ? confirmingForceUpdate : null
    if (action === 'forceUpdate' && !pastLiveTerminals) {
      return false
    }
    // The build the operator saw running; Update anyway is refused if the host moved past it.
    const incumbentVersion = status?.activeVersion ?? null
    setBusy(action)
    try {
      const selector = { selector: environment.id }
      const result =
        action === 'update' || action === 'forceUpdate'
          ? await api.update(
              pastLiveTerminals
                ? {
                    ...selector,
                    pastLiveTerminals: {
                      incumbentVersion: pastLiveTerminals.incumbentVersion,
                      ...(pastLiveTerminals.uncounted ? { uncounted: true as const } : {})
                    }
                  }
                : selector
            )
          : action === 'rollback'
            ? await api.rollback(selector)
            : action === 'recover' || action === 'restoreSnapshot'
              ? await api.recover({
                  ...selector,
                  acceptChangedState: action === 'restoreSnapshot'
                })
              : action === 'stop'
                ? await api.stop(selector)
                : action === 'forget'
                  ? await api.forget(selector)
                  : await api.cancelStop(selector)
      if (action === 'stop' || action === 'forget') {
        if (result.outcome !== 'unlinked' && result.outcome !== 'forgotten') {
          console.warn('Server removal refused', result)
          toast.error(managedServerOutcomeLabel(result))
          await loadStatus()
          return false
        }
        onChanged()
        return true
      }
      const forceable = action === 'update' ? orcadUpdateAnywayConfirmation(result) : null
      const message = forceable ? null : outcomeMessage(result)
      if (mountedRef.current) {
        if (forceable) {
          setConfirmingForceUpdate({
            incumbentVersion,
            ...(forceable === 'uncounted'
              ? { uncounted: true as const }
              : 'liveTerminals' in result && result.liveTerminals !== undefined
                ? { liveTerminals: result.liveTerminals }
                : {})
          })
        } else if (action === 'update' || action === 'forceUpdate') {
          setConfirmingForceUpdate(null)
        }
      }
      if (message) {
        toast.message(message)
      }
      if (
        mountedRef.current &&
        action === 'recover' &&
        result.outcome === 'refused' &&
        'code' in result &&
        result.code === APIMES_DAEMON_RECOVERY_CHANGED_STATE_CODE
      ) {
        setConfirmingRestore(true)
      }
      onChanged()
      return true
    } catch (error) {
      console.error('Server action failed', error)
      if (action === 'stop' || action === 'forget') {
        await loadStatus()
      } else {
        toast.error(
          t(
            'auto.components.settings.serverList.actionFailed',
            'Action failed. Check the host and try again.'
          )
        )
      }
      return false
    } finally {
      if (mountedRef.current) {
        setBusy(null)
      }
      if (action !== 'stop' && action !== 'forget') {
        void loadStatus()
      }
    }
  }

  return {
    status,
    statusError: statusFailed
      ? t(
          'auto.components.settings.serverList.connectionFailed',
          'Check the host connection and try again.'
        )
      : null,
    recovery: status?.recovery ?? null,
    busy,
    confirmingRestore,
    confirmingForceUpdate,
    setConfirmingForceUpdate,
    setConfirmingRestore,
    loadStatus,
    run
  }
}
