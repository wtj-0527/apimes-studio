// Mes fork layer (docs/mes/FORK.md): what the app shows spells a session address
// apimes_session_id:<id> (orca-session-address-prefix.ts), so agents and people send that spelling
// back. Requests are respelled to the stored spelling on the way in; replies carry it out again
// through applyMesBrand.
import {
  APIMES_SESSION_ADDRESS_PREFIX,
  withStoredSessionAddresses
} from '../../shared/agent-session/identity/orca-session-address-prefix'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** `value` (RPC params: JSON) with every APIMes-spelled session address in the stored spelling;
 *  the same value when nothing changes. */
export function withStoredSessionAddressParams<T>(value: T): T
export function withStoredSessionAddressParams(value: unknown): unknown {
  if (typeof value === 'string') {
    return withStoredSessionAddresses(value)
  }
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const respelled = withStoredSessionAddressParams(item)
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
    const respelled = withStoredSessionAddressParams(item)
    changed ||= respelled !== item
    next[key] = respelled
  }
  return changed ? next : value
}

/** A request whose params carry no APIMes spelling comes back as is, without a walk. */
export function withStoredSessionAddressRequest<R extends { readonly params?: unknown }>(
  request: R
): R {
  if (request.params === undefined || !mentionsApimesAddress(request.params)) {
    return request
  }
  return { ...request, params: withStoredSessionAddressParams(request.params) }
}

function mentionsApimesAddress(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.includes(APIMES_SESSION_ADDRESS_PREFIX)
  }
  if (Array.isArray(value)) {
    return value.some(mentionsApimesAddress)
  }
  return isPlainObject(value) && Object.values(value).some(mentionsApimesAddress)
}
