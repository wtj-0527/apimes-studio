// A leaf (its one import is import-free), so the CLI entry can spell a session address without the
// codec's zod graph.
import { isMesForkActive } from '../../branding/mes-fork-mode'

/** Upstream's spelling, which builds before APIMes Studio's rename stored and printed. */
export const LEGACY_SESSION_ADDRESS_PREFIX = 'orca_session_id:'

// Mes fork layer (docs/mes/FORK.md): APIMes Studio spells a session address apimes_session_id:<id>
// (王总 12-11) everywhere, stored rows, the phone and paired servers included; the legacy spelling
// is still read wherever an address comes in.
export const SESSION_ADDRESS_PREFIX = isMesForkActive()
  ? 'apimes_session_id:'
  : LEGACY_SESSION_ADDRESS_PREFIX

/** True for an address in either spelling. */
export function isSessionAddress(text: string): boolean {
  return text.startsWith(SESSION_ADDRESS_PREFIX) || text.startsWith(LEGACY_SESSION_ADDRESS_PREFIX)
}

/** The id after either spelling's prefix; null when `text` is no session address. */
export function sessionAddressBody(text: string): string | null {
  if (text.startsWith(SESSION_ADDRESS_PREFIX)) {
    return text.slice(SESSION_ADDRESS_PREFIX.length)
  }
  return text.startsWith(LEGACY_SESSION_ADDRESS_PREFIX)
    ? text.slice(LEGACY_SESSION_ADDRESS_PREFIX.length)
    : null
}

// Not inside a longer word: `creator_orca_session_id:` names a column, not an address.
const LEGACY_ADDRESS_IN_TEXT = /(^|[^\w-])orca_session_id:/g

/** `text` with every legacy-spelled session address respelled; the same string when none is. */
export function withCurrentSessionAddresses(text: string): string {
  return SESSION_ADDRESS_PREFIX !== LEGACY_SESSION_ADDRESS_PREFIX &&
    text.includes(LEGACY_SESSION_ADDRESS_PREFIX)
    ? text.replace(LEGACY_ADDRESS_IN_TEXT, `$1${SESSION_ADDRESS_PREFIX}`)
    : text
}
