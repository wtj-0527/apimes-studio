// Mes fork layer (docs/mes/FORK.md): APIMes Studio spells a session address apimes_session_id:<id>
// (orca-session-address-prefix.ts). An agent that remembers an orca_session_id:<id> from before the
// rename still reaches the session: requests are respelled on the way in.
import {
  LEGACY_SESSION_ADDRESS_PREFIX,
  SESSION_ADDRESS_PREFIX,
  withCurrentSessionAddresses
} from '../../shared/agent-session/identity/orca-session-address-prefix'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** `value` (RPC params: JSON) with every legacy-spelled session address respelled;
 *  the same value when nothing changes. */
export function withCurrentSessionAddressParams<T>(value: T): T
export function withCurrentSessionAddressParams(value: unknown): unknown {
  if (typeof value === 'string') {
    return withCurrentSessionAddresses(value)
  }
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const respelled = withCurrentSessionAddressParams(item)
      changed ||= respelled !== item
      return respelled
    })
    return changed ? next : value
  }
  if (!isPlainObject(value)) {
    return value
  }
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const respelled = withCurrentSessionAddressParams(item)
    changed ||= respelled !== item
    next[key] = respelled
  }
  return changed ? next : value
}

/** A request whose params carry no legacy spelling comes back as is, without a walk. */
export function withCurrentSessionAddressRequest<R extends { readonly params?: unknown }>(
  request: R
): R {
  if (
    SESSION_ADDRESS_PREFIX === LEGACY_SESSION_ADDRESS_PREFIX ||
    request.params === undefined ||
    !mentionsLegacyAddress(request.params)
  ) {
    return request
  }
  return { ...request, params: withCurrentSessionAddressParams(request.params) }
}

function mentionsLegacyAddress(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.includes(LEGACY_SESSION_ADDRESS_PREFIX)
  }
  if (Array.isArray(value)) {
    return value.some(mentionsLegacyAddress)
  }
  return isPlainObject(value) && Object.values(value).some(mentionsLegacyAddress)
}
