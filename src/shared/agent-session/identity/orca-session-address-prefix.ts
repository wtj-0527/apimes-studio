// A leaf (its one import is import-free), so the CLI entry can spell a session address without the
// codec's zod graph.
import { isMesForkActive } from '../../branding/mes-fork-mode'

export const SESSION_ADDRESS_PREFIX = 'orca_session_id:'

// Mes fork layer (docs/mes/FORK.md): APIMes Studio shows a session address as
// apimes_session_id:<id> (王总 12-11). Stored rows, paired servers and the phone keep the spelling
// above; what leaves the app is respelled (applyMesBrand) and what comes in reads either
// (withStoredSessionAddresses at the CLI and RPC entries).
export const APIMES_SESSION_ADDRESS_PREFIX = 'apimes_session_id:'

// Not inside a longer word: `creator_apimes_session_id:` would name no address.
const APIMES_ADDRESS_IN_TEXT = /(^|[^\w-])apimes_session_id:/g

/** `text` with every APIMes-spelled session address in the stored spelling; the same string when
 *  none is. */
export function withStoredSessionAddresses(text: string): string {
  return text.includes(APIMES_SESSION_ADDRESS_PREFIX)
    ? text.replace(APIMES_ADDRESS_IN_TEXT, `$1${SESSION_ADDRESS_PREFIX}`)
    : text
}

/** The id after either spelling's prefix; null when `text` is no session address. */
export function sessionAddressBody(text: string): string | null {
  if (text.startsWith(SESSION_ADDRESS_PREFIX)) {
    return text.slice(SESSION_ADDRESS_PREFIX.length)
  }
  return text.startsWith(APIMES_SESSION_ADDRESS_PREFIX)
    ? text.slice(APIMES_SESSION_ADDRESS_PREFIX.length)
    : null
}

// Not inside a longer word: `creator_orca_session_id:` names a column, not an address.
// Mail banners also print the sender upper-cased.
const STORED_ADDRESS_IN_TEXT = /(^|[^\w-])(orca_session_id|ORCA_SESSION_ID):/g

/** `text` as the app shows it: stored-spelled session addresses respelled APIMes's. */
export function withShownSessionAddresses(text: string): string {
  return isMesForkActive() && /orca_session_id:/i.test(text)
    ? text.replace(STORED_ADDRESS_IN_TEXT, (_match, before: string, name: string) =>
        name === 'ORCA_SESSION_ID'
          ? `${before}${APIMES_SESSION_ADDRESS_PREFIX.toUpperCase()}`
          : `${before}${APIMES_SESSION_ADDRESS_PREFIX}`
      )
    : text
}
