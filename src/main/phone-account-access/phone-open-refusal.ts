import type { PhoneOpenRefusal } from '../../shared/apimes/phone-confirm'
import type { ConnectorRuntimeKind } from '../connector-cloud/connector-machine'

/** Whether this phone may open this computer: null, or why not. Every rule on that belongs here. */
export function phoneOpenRefusal(facts: {
  /** As its pass proves them, never as Orca Cloud passed them on. */
  phone: { accountId: string; sessionId: string }
  /** The Orca account signed in here right now. */
  account: string | null
  /** The ended phone sign-ins, as Orca Cloud last listed them. */
  removedSessionIds: readonly string[]
  kind: ConnectorRuntimeKind
  /** A company turned Orca Relay off. */
  relayBlocked: boolean
  /** The person turned this on for this computer. */
  switchedOn: boolean
}): PhoneOpenRefusal | null {
  if (facts.phone.accountId !== facts.account) {
    return 'not_this_account'
  }
  if (facts.removedSessionIds.includes(facts.phone.sessionId)) {
    return 'phone_removed'
  }
  if (facts.kind !== 'desktop') {
    return 'failed'
  }
  if (facts.relayBlocked) {
    return 'company_rule'
  }
  return facts.switchedOn ? null : 'phone_access_off'
}
