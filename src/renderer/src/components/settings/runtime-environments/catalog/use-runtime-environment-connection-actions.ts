import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { unwrapRuntimeRpcResult } from '@/runtime/rpc/calls/runtime-rpc-result'
import { extractRuntimeTransportDiagnostics } from '@/runtime/hosts/connections/runtime-status-probe-diagnostics'
import { useAppStore } from '@/store/index'
import { describeRuntimeCompatBlock } from '@/runtime/hosts/display/runtime-host-copy'
import { showOutdatedServerNotice } from '@/runtime/hosts/updates/use-outdated-servers'
import { isRuntimeServerTooOld } from '#shared/execution-host/runtime-execution-host-health'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { evaluateHostDetails, type RuntimeHostDetails } from './runtime-environment-host-details'
import { NO_RUNTIME_VALUE, defaultEnvironmentId } from './runtime-environment-selection'
import { refreshRuntimeSidebar } from '@/hooks/ipc-events/workspace-catalog/runtime-sidebar-refresh'
import { appStoreActions } from '@/store/actions'
import { refreshDesktopAccess } from '../desktop-access'
import { DESKTOP_ENDPOINT } from '../../../../../../shared/apimes/desktop-remote'

type RuntimeEnvironmentConnectionActionParams = {
  allowLocalRuntime: boolean
  mountedRef: MutableRefObject<boolean>
  setDetailsByEnvironmentId: Dispatch<SetStateAction<Record<string, RuntimeHostDetails>>>
  setActiveRuntimeEnvironmentPreference: (environmentId: string | null) => Promise<boolean>
  getEnvironmentLabel: (value: string) => string
}

export function useRuntimeEnvironmentConnectionActions({
  allowLocalRuntime,
  mountedRef,
  setDetailsByEnvironmentId,
  setActiveRuntimeEnvironmentPreference,
  getEnvironmentLabel
}: RuntimeEnvironmentConnectionActionParams) {
  const t = useTranslate()
  // A Connect can outlast its limit while a stopped server starts, so several can run at once.
  const [connectingIds, setConnectingIds] = useState<ReadonlySet<string>>(new Set())
  const disconnectRequestedRef = useRef(new Set<string>())
  const [switchingValue, setSwitchingValue] = useState<string | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)

  const disconnectEnvironment = async (
    environment: PublicKnownRuntimeEnvironment
  ): Promise<boolean> => {
    disconnectRequestedRef.current.add(environment.id)
    setDisconnectingId(environment.id)
    setSwitchError(null)
    try {
      await window.api.runtimeEnvironments.disconnect({ selector: environment.id })
      // Disconnect retains the saved server; refresh attachment status only.
      await useAppStore.getState().readRuntimeHostStatusSnapshots()
      if (mountedRef.current) {
        setDetailsByEnvironmentId((current) => ({
          ...current,
          [environment.id]: {
            status: 'error',
            runtimeStatus: null,
            remoteControl: null,
            compatibility: null,
            error: null
          }
        }))
        toast.success(
          t(
            'auto.components.settings.RuntimeEnvironmentsPane.disconnectedServer',
            'Disconnected from {{value0}}.',
            { value0: environment.name }
          )
        )
      }
      return true
    } catch (error) {
      disconnectRequestedRef.current.delete(environment.id)
      if (environment.endpoints.some((e) => e.endpoint.startsWith(DESKTOP_ENDPOINT))) {
        const view = await refreshDesktopAccess()
        if (view.devices?.some((d) => d.environmentId === environment.id && d.error)) {
          return false
        }
      }
      console.error('Server connection action failed', error)
      const message = t(
        'auto.components.settings.serverList.actionFailed',
        'Action failed. Check the host and try again.'
      )
      if (mountedRef.current) {
        setSwitchError(message)
        toast.error(message)
      }
      return false
    } finally {
      if (mountedRef.current) {
        setDisconnectingId(null)
      }
    }
  }

  const connectEnvironment = async (
    environment: PublicKnownRuntimeEnvironment,
    pairing?: AbortSignal
  ): Promise<boolean> => {
    disconnectRequestedRef.current.delete(environment.id)
    setConnectingIds((current) => new Set(current).add(environment.id))
    try {
      const response = await window.api.runtimeEnvironments.connect({
        selector: environment.id,
        timeoutMs: environment.endpoints.some((e) => e.endpoint.startsWith(DESKTOP_ENDPOINT))
          ? 45000
          : 15_000
      })
      if (pairing?.aborted) {
        return false
      }
      const runtimeStatus = unwrapRuntimeRpcResult<RuntimeStatus>(response)
      const compatibility = evaluateHostDetails(runtimeStatus)
      // Connect verifies reachability; only a row's default action changes the default host.
      await useAppStore.getState().readRuntimeHostStatusSnapshots()
      if (mountedRef.current) {
        setDetailsByEnvironmentId((current) => ({
          ...current,
          [environment.id]: {
            status: 'ready',
            runtimeStatus,
            remoteControl: runtimeStatus.remoteControl ?? null,
            compatibility,
            error: null
          }
        }))
      }
      if (compatibility.kind === 'blocked') {
        if (mountedRef.current && compatibility.reason === 'server-too-old') {
          // Disconnected meanwhile: nothing would close the warning later.
          const { runtimeStatusByEnvironmentId } = useAppStore.getState()
          if (isRuntimeServerTooOld(runtimeStatusByEnvironmentId.get(environment.id))) {
            showOutdatedServerNotice(environment.id, environment.name, t)
          }
        } else if (mountedRef.current) {
          toast.error(describeRuntimeCompatBlock(compatibility, t, environment.name))
        }
        return false
      }
      await refreshRuntimeSidebar(environment.id)
      if (mountedRef.current && !disconnectRequestedRef.current.has(environment.id)) {
        toast.success(
          t(
            'auto.components.settings.RuntimeEnvironmentsPane.runtimeReachable',
            '{{value0}} is reachable.',
            { value0: environment.name }
          )
        )
      }
      return true
    } catch (error) {
      if (pairing || disconnectRequestedRef.current.has(environment.id)) {
        return false
      }
      console.error('Server connection action failed', error)
      const message = t(
        'auto.components.settings.serverList.connectionFailed',
        'Check the host connection and try again.'
      )
      const remoteControl = extractRuntimeTransportDiagnostics(error)
      await useAppStore.getState().readRuntimeHostStatusSnapshots()
      if (mountedRef.current) {
        setDetailsByEnvironmentId((current) => ({
          ...current,
          [environment.id]: {
            status: 'error',
            runtimeStatus: null,
            remoteControl: remoteControl ?? null,
            compatibility: null,
            error: message
          }
        }))
        toast.error(message)
      }
      return false
    } finally {
      if (mountedRef.current) {
        setConnectingIds((current) => new Set([...current].filter((id) => id !== environment.id)))
      }
    }
  }

  const switchToValue = useSwitchDefault({
    allowLocalRuntime,
    mountedRef,
    setActiveRuntimeEnvironmentPreference,
    getEnvironmentLabel,
    setSwitchingValue,
    setSwitchError
  })
  return {
    connectingIds,
    switchingValue,
    disconnectingId,
    switchError,
    setSwitchError,
    connectPairedComputer: async (id: string, signal: AbortSignal) => {
      const environments = await window.api.runtimeEnvironments.list()
      const row = environments.find((e) => e.id === id)
      if (!row || signal.aborted) {
        return false
      }
      appStoreActions.setRuntimeEnvironments(environments)
      const connected = await connectEnvironment(row, signal)
      if (connected) {
        await refreshDesktopAccess()
      }
      return connected
    },
    connectEnvironment,
    disconnectEnvironment,
    switchToValue
  }
}

export function useSwitchDefault({
  allowLocalRuntime,
  mountedRef,
  setActiveRuntimeEnvironmentPreference,
  getEnvironmentLabel,
  setSwitchingValue,
  setSwitchError
}: Omit<RuntimeEnvironmentConnectionActionParams, 'setDetailsByEnvironmentId'> & {
  setSwitchingValue: (value: string | null) => void
  setSwitchError: (error: string | null) => void
}) {
  const t = useTranslate()
  const switchToValue = async (value: string): Promise<boolean> => {
    if (value === NO_RUNTIME_VALUE) {
      return false
    }
    setSwitchingValue(value)
    setSwitchError(null)
    try {
      const switched = await setActiveRuntimeEnvironmentPreference(
        defaultEnvironmentId(value, allowLocalRuntime)
      )
      if (switched) {
        if (mountedRef.current) {
          toast.success(
            t(
              'auto.components.settings.RuntimeEnvironmentsPane.99ac81fb43',
              'Switched to {{value0}}.',
              { value0: getEnvironmentLabel(value) }
            )
          )
        }
        return true
      }
      if (mountedRef.current) {
        setSwitchError(
          t(
            'auto.components.settings.RuntimeEnvironmentsPane.actionErrors.switchBlocked',
            'Could not switch servers. Fix the issue and try again.'
          )
        )
      }
      return false
    } catch (error) {
      const message =
        readIpcErrorDetail(error) ??
        t(
          'auto.components.settings.RuntimeEnvironmentsPane.actionErrors.switchFailed',
          'Failed to switch servers.'
        )
      if (mountedRef.current) {
        setSwitchError(message)
        toast.error(message)
      }
      return false
    } finally {
      if (mountedRef.current) {
        setSwitchingValue(null)
      }
    }
  }

  return switchToValue
}
