import { PHONE_REMOVED_NOTICE } from '../../../../src/shared/phone-pass-contract'
import type { RpcResponse } from '../rpc/rpc-wire-types'

/** What a computer itself said, through the encrypted channel. */
type PhoneVerdict = 'removed' | 'refused'
type Listener = (verdict: PhoneVerdict) => void
const byHost = new Map<string, Set<Listener>>()

/** Whether a computer says, right before it cuts this phone off, that it was removed there. */
export const isPhoneRemovedNotice = (response: RpcResponse): boolean =>
  !response.ok &&
  response.id === PHONE_REMOVED_NOTICE.id &&
  response.error.code === PHONE_REMOVED_NOTICE.error.code

function note(hostId: string | undefined, verdict: PhoneVerdict): void {
  for (const listener of byHost.get(hostId ?? '') ?? []) {
    listener(verdict)
  }
}

/** Heard on any of a computer's connections, once that one is closed. */
export const notePhoneRemoved = (hostId: string | undefined): void => note(hostId, 'removed')

/** A computer kept refusing this phone's credentials. */
export const notePhoneRefused = (hostId: string | undefined): void => note(hostId, 'refused')

export function onPhoneVerdict(hostId: string, listener: Listener): () => void {
  const listeners = byHost.get(hostId) ?? new Set<Listener>()
  byHost.set(hostId, listeners.add(listener))
  return () => void listeners.delete(listener)
}
