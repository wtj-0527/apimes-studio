// APIMes fork layer: the paired desktop's APIMes sign-in, which the phone's Accounts screen and home
// usage cards ask for. The mock desktop is signed out.
import {
  APIMES_ACCOUNT_STATUS_METHOD,
  APIMES_ACCOUNT_USAGE_METHOD,
  type ApimesHostAccountStatus
} from '../../src/shared/apimes/apimes/apimes-host-account'
import type { RpcRequest, RpcResponse } from './mock-server-rpc-handlers'

const SIGNED_OUT: ApimesHostAccountStatus = { connected: false, keyHint: null }

export function handleApimesMockApimesRequest(
  request: RpcRequest,
  respond: (response: RpcResponse) => void,
  success: (id: string, result: unknown) => RpcResponse
): boolean {
  if (request.method === APIMES_ACCOUNT_STATUS_METHOD) {
    respond(success(request.id, SIGNED_OUT))
    return true
  }
  if (request.method === APIMES_ACCOUNT_USAGE_METHOD) {
    respond(success(request.id, null))
    return true
  }
  return false
}
