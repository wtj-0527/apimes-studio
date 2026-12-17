import { isAgentSessionId } from './agent-session-id'
import { isTerminalHandle } from '../../terminal/terminal-handle-prefix'
import {
  LEGACY_SESSION_PREFIX,
  SESSION_ADDRESS_PREFIX,
  sessionAddressBody
} from './orca-session-address-prefix'

/** Orca-minted structured session identity (record id/APIMES_STUDIO_AGENT_SESSION_ID), never provider identity. Orchestration stores bare lineage-root ids after /clear,
 * not live replacement ids; derive mail spelling orca_session_id:<id> alongside run:/dispatch: addresses.
 * Resolve execution location from records. PTYs have no id today; never use pane keys because later agents inherit panes. */

declare const orcaSessionIdBrand: unique symbol
declare const orcaSessionAddressBrand: unique symbol

/** A bare Orca session id; only `isOrcaSessionId` and `parseOrcaSessionAddress` produce one. */
export type OrcaSessionId = string & { readonly [orcaSessionIdBrand]: true }
/** An `orca_session_id:<id>` mail address; only `formatOrcaSessionAddress` produces one. */
export type OrcaSessionAddress = string & { readonly [orcaSessionAddressBrand]: true }

export function isOrcaSessionId(id: string): id is OrcaSessionId {
  return isAgentSessionId(id) && !isTerminalHandle(id)
}

/** A plain random UUID; the agent is on the record, never in the ID. */
export function createOrcaSessionId(randomUuid: () => string): OrcaSessionId {
  const id = randomUuid()
  // Always true for a UUID; the check brands the id without a type assertion.
  if (!isOrcaSessionId(id)) {
    throw new Error(`Not an Orca session id: ${id}`)
  }
  return id
}

export function formatOrcaSessionAddress(orcaSessionId: OrcaSessionId): OrcaSessionAddress {
  const address = `${SESSION_ADDRESS_PREFIX}${orcaSessionId}`
  // Always true for a checked id; the check brands the address without a type assertion.
  if (!isOrcaSessionAddress(address)) {
    throw new Error(`Not an Orca session id: ${orcaSessionId}`)
  }
  return address
}

export function sessionAddressForClipboard(value: string | null): OrcaSessionAddress | null {
  if (typeof value !== 'string') {
    return null
  }
  const id = value.startsWith(LEGACY_SESSION_PREFIX)
    ? value.slice(LEGACY_SESSION_PREFIX.length)
    : sessionAddressBody(value)
  return id !== null && isOrcaSessionId(id) ? formatOrcaSessionAddress(id) : null
}

export function parseOrcaSessionAddress(address: string | null | undefined): OrcaSessionId | null {
  const id = address ? sessionAddressBody(address) : null
  return id !== null && isOrcaSessionId(id) ? id : null
}

function isOrcaSessionAddress(address: string): address is OrcaSessionAddress {
  return parseOrcaSessionAddress(address) !== null
}
