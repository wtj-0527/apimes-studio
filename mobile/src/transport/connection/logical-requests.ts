import type { RpcResponse } from '../rpc/rpc-wire-types'
import type { RpcClient } from '../rpc/rpc-client-contract'
import { projectMobileRpcRequestParams } from '../rpc/mobile-rpc-request-projection'
import { readMobileStagedReply } from '../rpc/rpc-staged-reply-read'
import type { StableLogicalRpcClient } from './logical-client-contract'
import { isRpcDeliveryUnknown } from '../rpc/rpc-delivery-ambiguity'
import { LogicalClientCutoverError } from './logical-client-cutover-error'
import { LogicalClientSuspendedError } from './logical-client-suspended-error'
import { readWithPeer } from './peer-download'

export class LogicalRequests {
  private pending = 0
  private readonly idle = new Set<() => void>()

  busy() {
    return this.pending > 0
  }

  waitForIdle() {
    return new Promise<void>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer)
        this.idle.delete(finish)
        resolve()
      }
      const timer = setTimeout(() => {
        this.idle.delete(finish)
        reject(new Error('Session still busy'))
      }, 5000)
      this.idle.add(finish)
    })
  }

  async send(
    logical: StableLogicalRpcClient,
    session: RpcClient,
    suspended: () => boolean,
    ...[method, params, options]: Parameters<RpcClient['sendRequest']>
  ): Promise<RpcResponse> {
    const generation = logical.getGeneration()
    this.pending++
    try {
      const response = await readWithPeer(logical, method, params, options?.signal, (input) =>
        session.sendRequest(method, projectMobileRpcRequestParams(method, input), options)
      )
      // A staged reply's parts live on the session that answered.
      return await readMobileStagedReply(response, session, options)
    } catch (error) {
      if (logical.getGeneration() !== generation) {
        throw new LogicalClientCutoverError(error)
      }
      if (suspended() && !isRpcDeliveryUnknown(error)) {
        throw new LogicalClientSuspendedError()
      }
      throw error
    } finally {
      if (--this.pending === 0) {
        this.idle.forEach((finish) => finish())
      }
    }
  }
}
