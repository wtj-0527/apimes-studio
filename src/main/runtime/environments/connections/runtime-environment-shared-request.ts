import type { RemoteRuntimeSharedConnectionDiagnostics } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-types'
import {
  desktopEndpoint,
  DesktopRelayInterrupted
} from '../../../apimes/desktop-remote/desktop-links'
import { observeSharedControlStatusResponse } from './runtime-environment-verified-runtime'
import { isRuntimeEnvironmentManuallyDisconnected } from '../connectivity/runtime-environment-manual-disconnect'
import type { PairedRuntimeConnection } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import type { RemoteRuntimeSharedControlConnection } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import type {
  RuntimeOrchestrationEnvelope,
  RuntimeRequestGuard,
  RuntimeRequestPreparation,
  RuntimeRpcResponse
} from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
export function sharedRequest<TResult>(
  connection: RemoteRuntimeSharedControlConnection,
  current: () => boolean,
  environmentId: string,
  pairedConnection: PairedRuntimeConnection,
  ...[
    method,
    params,
    timeoutMs,
    envelope,
    signal,
    prepareRequest,
    prepareGuard,
    responseTimeoutMs,
    idlePassive,
    onDispatched
  ]: SharedRequestArgs
): Promise<RuntimeRpcResponse<TResult>> {
  const observeStatus = method === 'status.get' && envelope?.executionHost === undefined
  let statusSocket: number | undefined
  const request = (budget: number) =>
    connection.request<TResult>(method, params, budget, envelope, signal, {
      ...(observeStatus
        ? { beforeSend: () => void (statusSocket = connection.socketGeneration.peek()) }
        : {}),
      prepareRequest,
      prepareGuard,
      responseTimeoutMs,
      idlePassive,
      onDispatched
    })
  const deadline = performance.now() + timeoutMs
  const pending = request(timeoutMs).catch((error: unknown) => {
    const budget = Math.floor(deadline - performance.now())
    if (
      !desktopEndpoint(pairedConnection.endpoint) ||
      !['status.get', 'repo.list', 'worktree.list'].includes(method) ||
      envelope ||
      prepareGuard ||
      prepareRequest ||
      responseTimeoutMs !== undefined ||
      signal?.aborted ||
      !(error instanceof DesktopRelayInterrupted) ||
      budget <= 0 ||
      !current() ||
      isRuntimeEnvironmentManuallyDisconnected(environmentId)
    ) {
      throw error
    }
    return request(budget)
  })
  return observeStatus
    ? observeSharedControlStatusResponse(connection, () => statusSocket, pending)
    : pending
}

export type SharedRequestArgs = [
  method: string,
  params: unknown,
  timeoutMs: number,
  envelope?: RuntimeOrchestrationEnvelope,
  signal?: AbortSignal,
  prepareRequest?: RuntimeRequestPreparation,
  prepareGuard?: RuntimeRequestGuard,
  responseTimeoutMs?: number,
  idlePassive?: boolean,
  onDispatched?: () => void
]

export function connectionDiagnostics(environmentId: string, endpoint: string) {
  let recoveringUntil = 0
  return (
    diagnostics: RemoteRuntimeSharedConnectionDiagnostics
  ): RemoteRuntimeSharedConnectionDiagnostics => {
    if (desktopEndpoint(endpoint)) {
      if (
        diagnostics.state === 'ready' ||
        diagnostics.lastCloseCause === 'local' ||
        diagnostics.lastCloseCause === 'socket_close'
      ) {
        recoveringUntil = 0
      } else if (
        !recoveringUntil &&
        diagnostics.lastConnectedAt &&
        diagnostics.lastCloseCause === 'socket_error' &&
        diagnostics.state === 'closed'
      ) {
        recoveringUntil = performance.now() + 15000
      }
      if (
        performance.now() < recoveringUntil &&
        !isRuntimeEnvironmentManuallyDisconnected(environmentId)
      ) {
        return { ...diagnostics, state: 'reconnecting' }
      }
    }
    return diagnostics
  }
}
