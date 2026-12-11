// A leaf (its one import is import-free), so the CLI entry can spell a session address without the
// codec's zod graph.
import { isMesForkActive } from '../../branding/mes-fork-mode'

// Mes fork layer (docs/mes/FORK.md): APIMes Studio spells a session address apimes_session_id:<id>
// (王总 12-11) everywhere, stored rows, the phone and paired servers included.
export const SESSION_ADDRESS_PREFIX = isMesForkActive() ? 'apimes_session_id:' : 'orca_session_id:'

export function isSessionAddress(text: string): boolean {
  return text.startsWith(SESSION_ADDRESS_PREFIX)
}

/** The id after the prefix; null when `text` is no session address. */
export function sessionAddressBody(text: string): string | null {
  return isSessionAddress(text) ? text.slice(SESSION_ADDRESS_PREFIX.length) : null
}
