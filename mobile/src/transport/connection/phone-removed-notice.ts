import { PHONE_REMOVED_NOTICE } from '../../../../src/shared/phone-pass-contract'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { RpcResponse } from '../rpc/rpc-wire-types'

type Listeners = ReturnType<typeof createListenerSet>
const byHost = new Map<string, Listeners>()

/** Whether a computer says, right before it cuts this phone off, that it was removed there. */
export const isPhoneRemovedNotice = (response: RpcResponse): boolean =>
  !response.ok &&
  response.id === PHONE_REMOVED_NOTICE.id &&
  response.error.code === PHONE_REMOVED_NOTICE.error.code

/** Heard on any of a computer's connections, once that one is closed. */
export function notePhoneRemoved(hostId: string | undefined): void {
  byHost.get(hostId ?? '')?.notify()
}

export function onPhoneRemoved(hostId: string, listener: () => void): () => void {
  const listeners = byHost.get(hostId) ?? createListenerSet()
  byHost.set(hostId, listeners)
  return listeners.subscribe(listener)
}
