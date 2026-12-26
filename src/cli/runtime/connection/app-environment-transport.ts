import {
  LOCAL_ENVIRONMENT_CALL,
  type LocalEnvironmentReply
} from '../../../shared/remote-runtime/rpc/local-environment-call'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeOrchestrationEnvelope } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { getPreferredPairedRuntimeConnection } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { resolveEnvironment } from '../pairing/environments'
import { sendLocalRuntimeRequest, type LocalRuntimeRequest } from './local-runtime-send'
import { RuntimeClientError, RuntimeRpcFailureError } from './types'
import type { RemoteTransport } from './remote-runtime-compat-gate'

export async function appEnvironmentTransport(
  local: Pick<LocalRuntimeRequest, 'userDataPath' | 'fence' | 'restartWait'>,
  selector: string,
  endpoint: string
): Promise<RemoteTransport> {
  const environment = await resolveEnvironment(local.userDataPath, selector)
  if (getPreferredPairedRuntimeConnection(environment).endpoint !== endpoint) {
    throw new RuntimeClientError(
      'remote_runtime_unavailable',
      'The pairing changed. Run the command again.'
    )
  }
  async function send<T>(
    method: string,
    params: unknown,
    timeoutMs: number,
    envelope?: RuntimeOrchestrationEnvelope,
    signal?: AbortSignal,
    linkId?: string
  ) {
    signal?.throwIfAborted()
    const { response } = await sendLocalRuntimeRequest<LocalEnvironmentReply<T>>({
      ...local,
      method: LOCAL_ENVIRONMENT_CALL,
      timeoutMs,
      envelope: envelope ?? {},
      params: {
        environmentId: environment.id,
        revision: environment.pairingRevision ?? environment.createdAt,
        method,
        params,
        timeoutMs,
        linkId,
        executionHost: envelope?.executionHost
      },
      recover: (error) => error
    }).catch((error: unknown) => {
      if (
        error instanceof RuntimeClientError &&
        error.code === 'runtime_unavailable' &&
        !error.data
      ) {
        throw new RuntimeClientError(
          'runtime_unavailable',
          'Start APIMes Studio on this computer to use this paired environment.',
          { requestSent: false }
        )
      }
      throw error
    })
    if (!response.ok) {
      if (response.error.code === 'method_not_found') {
        throw new RuntimeClientError(
          'remote_runtime_unavailable',
          'Update APIMes Studio on this computer to forward paired environment commands.'
        )
      }
      throw new RuntimeRpcFailureError(response)
    }
    return response.result
  }
  return {
    appOwned: true,
    async sendWebSocketRequest<T>(
      ...[_connection, method, params, timeoutMs, envelope, signal]: Parameters<
        RemoteTransport['sendWebSocketRequest']
      >
    ) {
      return (await send<T>(method, params, timeoutMs, envelope, signal)).response
    },
    async sendWebSocketRequestWithStatusPreflight<T>(
      ...[
        _connection,
        method,
        params,
        timeoutMs,
        validate,
        envelope,
        selection,
        signal
      ]: Parameters<RemoteTransport['sendWebSocketRequestWithStatusPreflight']>
    ) {
      const { response: status, linkId } = await send<RuntimeStatus>(
        'status.get',
        undefined,
        timeoutMs,
        undefined,
        signal
      )
      validate(status)
      if (!status.ok) {
        throw new RuntimeRpcFailureError(status)
      }
      const selected = selection ? selection.paramsForStatus(status.result) : params
      signal?.throwIfAborted()
      selection?.onDispatch?.()
      return (await send<T>(method, selected, timeoutMs, envelope, signal, linkId)).response
    }
  }
}
