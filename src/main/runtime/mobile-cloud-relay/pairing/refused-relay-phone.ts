import type { MobilePairingConnectionContext } from '../../rpc/server/runtime-rpc-pairing-types'
import { RELAY_PAIRED_PHONE_LIMIT_CODE } from '../../../../shared/apimes/relay-paired-phone-limit'

// APIMes fork layer: a phone pairing through the relay is registered on this desktop before the relay
// decides on its credential. When the relay refuses it past the account's paired-phone limit, the
// phone gives up ("too many phones"), so the desktop drops the registration too. A phone on the
// same network keeps its pairing, LAN only (src/shared/apimes/relay-paired-phone-limit.ts).
export function isRefusedRelayPathPhone(
  context: MobilePairingConnectionContext,
  error: unknown
): boolean {
  return (
    context.transport.transport !== 'direct' &&
    error instanceof Error &&
    error.message === RELAY_PAIRED_PHONE_LIMIT_CODE
  )
}

// The revoke closes the socket the refusal travels on, so it waits until the phone has it.
export const REFUSED_RELAY_PHONE_REVOKE_DELAY_MS = 3000

export async function provisionDroppingRefusedRelayPhone<T>(
  context: MobilePairingConnectionContext,
  provision: () => Promise<T>,
  revoke: (deviceId: string) => Promise<unknown>
): Promise<T> {
  try {
    return await provision()
  } catch (error) {
    if (isRefusedRelayPathPhone(context, error)) {
      const timer = setTimeout(() => {
        void revoke(context.deviceId).catch(() => {})
      }, REFUSED_RELAY_PHONE_REVOKE_DELAY_MS)
      timer.unref?.()
    }
    throw error
  }
}
