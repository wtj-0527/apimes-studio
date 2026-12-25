import {
  getActiveCloudCapabilities,
  getActiveOrcaSessionAccount
} from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { getPreferredPairedRuntimeConnection } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { resolveEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { isAppOnlyEndpoint } from '../../../../shared/remote-runtime/pairing/runtime-relay-endpoint'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { runtimeEnvironmentConnectionPairingKey } from '../../../ipc/runtime-environments/connections/runtime-environment-capability-evidence'
import {
  sharedControlConnections,
  type CachedSharedControlConnection
} from '../../../ipc/runtime-environments/connections/runtime-environment-connection-caches'
import { isRuntimeEnvironmentManuallyDisconnected } from '../../../ipc/runtime-environments/connectivity/runtime-environment-manual-disconnect'
import type { RpcRequest, RpcResponse } from '../core'
import { classifyRuntimeLongPoll } from './runtime-rpc-long-poll'

// The socket identifies a desktop, so never forward methods that grant a person more than a CLI agent.
const writes = new Set(['bots.chats.open', 'orchestration.send'])
const readsAllowed = new Set([
  'status.get',
  'bots.list',
  'bots.roster',
  'orchestration.runCurrent',
  'bots.items.list',
  'bots.work.list',
  'bots.chats',
  'worktree.ps',
  'automation.list',
  'orchestration.inbox',
  'orchestration.workerList',
  'orchestration.workerShow'
])
const LocalEnvironmentCall = lazyZodSchema(() =>
  z.object({
    environmentId: z.string().min(1),
    revision: z.number(),
    method: z.string().min(1),
    params: z.unknown().optional(),
    timeoutMs: z.number().int().positive().max(2147483647),
    linkId: z.string().optional(),
    executionHost: z.never().optional()
  })
)
type Link = {
  id: string
  capabilities: ReturnType<typeof getActiveCloudCapabilities>
  account: string | null
  revision: number
  generation: number
  reads: Map<string, Promise<RuntimeRpcResponse<unknown>>>
}
const links = new WeakMap<CachedSharedControlConnection, Link>()

export async function forwardLocalEnvironmentCall(
  userDataPath: string,
  request: RpcRequest,
  runtimeId: string,
  streaming: ReadonlySet<string>,
  signal?: AbortSignal
): Promise<RpcResponse> {
  const { id } = request
  const _meta = { runtimeId }
  const fail = (message: string, code = 'remote_runtime_unavailable'): RpcResponse => ({
    id,
    _meta,
    ok: false,
    error: { code, message }
  })
  const parsed = LocalEnvironmentCall.safeParse(request.params)
  if (!parsed.success) {
    return fail(
      'Expected a single paired computer and a valid request. Nested forwarding is not supported.',
      'invalid_argument'
    )
  }
  const { method, params, environmentId, revision, timeoutMs, linkId } = parsed.data
  if (streaming.has(method) || classifyRuntimeLongPoll({ ...request, method, params })) {
    return fail(
      'Streaming and long waits require a direct connection. Run this command on the paired computer.',
      'invalid_argument'
    )
  }
  if (
    typeof params === 'object' &&
    params !== null &&
    ('on' in params || 'onClient' in params || 'executionHost' in params || 'files' in params)
  ) {
    return fail('Forwarding to another computer or attaching files is not supported.', 'forbidden')
  }
  if (!readsAllowed.has(method) && !writes.has(method)) {
    return fail(
      'This command requires a direct connection. Run it on the paired computer.',
      'invalid_argument'
    )
  }
  const environment = await resolveEnvironment(userDataPath, environmentId).catch(() => null)
  if (
    !environment ||
    environment.id !== environmentId ||
    (environment.pairingRevision ?? environment.createdAt) !== revision
  ) {
    return fail('The pairing changed. Select the environment again.')
  }
  const paired = getPreferredPairedRuntimeConnection(environment)
  if (!isAppOnlyEndpoint(paired.endpoint) || paired.credential.teammateView) {
    return fail('This pairing cannot use desktop forwarding.', 'forbidden')
  }
  const cached = sharedControlConnections.get(environmentId)
  if (
    !cached ||
    cached.pairingKey !== runtimeEnvironmentConnectionPairingKey(paired) ||
    isRuntimeEnvironmentManuallyDisconnected(environmentId)
  ) {
    return fail('The paired computer is offline. Connect it in APIMes Studio.')
  }
  const { connection } = cached
  if (!connection.isReady()) {
    return fail(
      connection.getDiagnostics().state === 'closed'
        ? 'The paired computer is offline. Connect it in APIMes Studio.'
        : 'APIMes Studio is reconnecting to the paired computer. Wait for it to connect.'
    )
  }
  const generation = connection.socketGeneration.peek()
  const capabilities = getActiveCloudCapabilities()
  const account = getActiveOrcaSessionAccount()
  let link = links.get(cached)
  if (
    !link ||
    link.generation !== generation ||
    link.capabilities !== capabilities ||
    link.account !== account ||
    link.revision !== revision
  ) {
    link = { id: randomUUID(), generation, account, capabilities, revision, reads: new Map() }
    links.set(cached, link)
  }
  if (linkId !== undefined ? linkId !== link.id : method !== 'status.get') {
    return fail('The paired connection changed before dispatch. Run the command again.')
  }
  const envelope = {
    orchestrationCapability:
      'orchestrationCapability' in request && typeof request.orchestrationCapability === 'string'
        ? request.orchestrationCapability
        : undefined,
    orchestrationContractVersion: request.orchestrationContractVersion,
    orchestrationRequestId: request.orchestrationRequestId,
    compatibilityInvocationId: request.compatibilityInvocationId,
    orchestrationCompatibilityEvidence: request.orchestrationCompatibilityEvidence
  }
  // A refresh asks for the same inventory from several independent CLI processes.
  const key =
    method === 'status.get' || method === 'bots.list' || method === 'worktree.ps'
      ? JSON.stringify([method, params, envelope.orchestrationCapability])
      : null
  const stillCurrent = () =>
    connection.isReady() &&
    connection.socketGeneration.peek() === generation &&
    sharedControlConnections.get(environmentId) === cached &&
    getActiveCloudCapabilities() === capabilities &&
    getActiveOrcaSessionAccount() === account &&
    !isRuntimeEnvironmentManuallyDisconnected(environmentId)
  const reads = link.reads
  try {
    let pending = key ? reads.get(key) : undefined
    if (!pending) {
      pending = connection.request(method, params, timeoutMs, envelope, key ? undefined : signal, {
        beforeSend: () => {
          if (!stillCurrent()) {
            throw new Error('Connection changed')
          }
        }
      })
      if (key && reads.size < 8) {
        reads.set(key, pending)
        const clear = () => {
          if (reads.get(key) === pending) {
            reads.delete(key)
          }
        }
        void pending.then((reply) => {
          if (reply.ok) {
            setTimeout(clear, 750).unref()
          } else {
            clear()
          }
        }, clear)
      }
    }
    const response = await pending
    if (!stillCurrent() && !writes.has(method)) {
      return fail('The paired connection changed during the read.')
    }
    // The shared desktop may receive a consent receipt that a CLI connection would never get.
    if (
      method === 'status.get' &&
      response.ok &&
      typeof response.result === 'object' &&
      response.result !== null &&
      'agentCliReceiptToken' in response.result
    ) {
      const { agentCliReceiptToken: _receipt, ...result } = response.result
      return { id, ok: true, _meta, result: { linkId: link.id, response: { ...response, result } } }
    }
    return { id, ok: true, _meta, result: { linkId: link.id, response } }
  } catch {
    return fail(
      'The connection to the paired computer was interrupted. Check whether changes took effect before retrying.'
    )
  } finally {
    if (writes.has(method)) {
      reads.clear()
    }
  }
}
