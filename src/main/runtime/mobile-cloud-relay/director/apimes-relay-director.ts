// APIMes fork layer (docs/apimes/FORK.md): relay-http-client.ts's APIMes parts, kept here so that
// upstream file stays within its line limit.
import { orcaFileName } from '../../../../shared/branding/apimes-machine-names'
import { cancelUnreadResponseBody } from '../../../lib/unread-response-body'

// Mirror relay-contract RELAY_HOST_CAPABILITY_ORIGIN_ALTERNATES and
// RELAY_HOST_CAPABILITY_FRONT_DOOR_AUTH. A header, not a body key, so an older director ignores it;
// a director sends alternateCellUrls / authOrigin only when it sees the matching capability.
// APIMes: the header carries the product's name, not Orca's.
export const RELAY_ASSIGN_CAPABILITY_HEADERS = {
  [orcaFileName('x-orca-host-capabilities')]: 'origin-alternates-v1, front-door-auth-v1'
}

/** A refused token exchange's server code: a 402 says why the APIMes Studio subscription refused
 *  the relay (studio_plan_required / relay_daily_limit). Any other body is left unread. */
export async function relayRefusalCode(response: Response): Promise<string | null> {
  const code = response.status === 402 ? await relayErrorCode(response) : null
  if (code === null) {
    await cancelUnreadResponseBody(response)
  }
  return code
}

async function relayErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json()
    const code = typeof body === 'object' && body !== null && 'error' in body ? body.error : null
    return typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code) ? code : null
  } catch {
    return null
  }
}
