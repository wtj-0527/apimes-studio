// A leaf (its one import is import-free), so the CLI entry can spell a session address without the
// codec's zod graph.
import { isApimesForkActive } from '../../branding/apimes-fork-mode'

// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio spells a session address apimes_session_id:<id>
// (王总 12-11) everywhere, stored rows, the phone and paired servers included.
export const LEGACY_SESSION_PREFIX = 'orca_session_id:'
export const SESSION_ADDRESS_PREFIX = isApimesForkActive()
  ? 'apimes_session_id:'
  : LEGACY_SESSION_PREFIX

export function isSessionAddress(text: string): boolean {
  return text.startsWith(SESSION_ADDRESS_PREFIX)
}

/** The id after the prefix; null when `text` is no session address. */
export function sessionAddressBody(text: string): string | null {
  return isSessionAddress(text) ? text.slice(SESSION_ADDRESS_PREFIX.length) : null
}
