import type { RuntimeRpcResponse } from './runtime-rpc-envelope'

// Only the authenticated local socket accepts this method. An older app must never run the inner method locally.
export const LOCAL_ENVIRONMENT_CALL = 'runtime.callEnvironment'

export type LocalEnvironmentReply<T> = {
  linkId: string
  response: RuntimeRpcResponse<T>
}
