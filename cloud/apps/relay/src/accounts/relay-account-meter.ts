import type { PrimaryPath } from '../forwarder/primary-path.js'
// APIMes Studio subscription on the relay: per account (the relay token's subject, the APIMes
// user id) it counts the bytes forwarded between phones and desktops and enforces what APIMes
// answered to the last report: the paired-phone limit and the accounts to block (no live
// subscription, or the day's traffic cap reached). APIMes is the authority; the relay only applies
// its answer. The paired-phone limit is enforced where a phone gets its relay credential
// (credentials/credential-store.ts).

import type { PairedPhoneLimit } from '../credentials/account-devices.js'

export const RELAY_DEFAULT_MAX_PAIRED_PHONES_PER_ACCOUNT = 3

export type RelayAccountRefusal =
  | 'studio_plan_required'
  | 'relay_daily_limit'
  // The phone sent no valid app token while APIMes requires one (official app on a genuine device).
  | 'app_attestation_required'

export type RelayAccountAnswer = {
  maxDesktopLinksPerAccount?: number
  maxPairedPhonesPerAccount: number
  blocked: readonly string[]
  // Why each blocked account is blocked; missing = no subscription.
  blockedReasons?: Readonly<Record<string, string>>
  nextReportSeconds?: number
  // Phones must present a valid app token; absent keeps the last answer.
  requireAppAttestation?: boolean
  // Relay hosts free of the paired-phone limit (the App Store / Google Play review desktop behind
  // an APIMes review pairing code); absent keeps the last answer.
  limitExemptHosts?: readonly string[]
}

export class RelayAccountMeter {
  private bytes = new Map<string, number>()
  private blocked = new Map<string, RelayAccountRefusal>()
  private maxDesktopLinks = 2
  get maxDesktopLinksPerAccount(): number {
    return this.maxDesktopLinks
  }

  private maxPairedPhones: number
  private requireApp = false
  private exemptHosts: ReadonlySet<string> = new Set()

  constructor(
    maxPairedPhonesPerAccount = RELAY_DEFAULT_MAX_PAIRED_PHONES_PER_ACCOUNT,
    private readonly primaryPath?: PrimaryPath
  ) {
    this.maxPairedPhones = maxPairedPhonesPerAccount
  }

  // May this account attach this phone? Null = yes. appAttested: the phone sent a valid app token.
  admitPhone(userId: string, appAttested = true): RelayAccountRefusal | null {
    const blocked = this.blocked.get(userId)
    if (blocked) {
      return blocked
    }
    return this.requireApp && !appAttested ? 'app_attestation_required' : null
  }

  get requireAppAttestation(): boolean {
    return this.requireApp
  }

  recordSplice(...[session, phone, connId, bytes]: [...Parameters<PrimaryPath['forwarded']>, number]) {
    this.addBytes(session.identity.sub, bytes)
    if (bytes > 0) {
      this.primaryPath?.forwarded(session, phone, connId)
    }
  }
  observePhone?: (bytes: number) => void
  addBytes(userId: string, bytes: number): void {
    this.observePhone?.(bytes)
    if (!(bytes > 0)) {
      return
    }
    this.bytes.set(userId, (this.bytes.get(userId) ?? 0) + bytes)
  }

  // The bytes since the last report; give them back with restoreBytes when the report fails.
  pendingBytes() {
    let total = 0
    for (const n of this.bytes.values()) {
      total += n
    }
    return total
  }

  takeBytes(): Map<string, number> {
    const taken = this.bytes
    this.bytes = new Map()
    return taken
  }

  restoreBytes(taken: ReadonlyMap<string, number>): void {
    for (const [userId, bytes] of taken) {
      this.addBytes(userId, bytes)
    }
  }

  // Applies APIMes' answer and returns the accounts newly blocked (their phones must close).
  apply(answer: RelayAccountAnswer): string[] {
    const limit = answer.maxDesktopLinksPerAccount
    if (limit !== undefined && Number.isInteger(limit) && limit >= 1 && limit <= 10) {
      this.maxDesktopLinks = limit
    }
    if (Number.isInteger(answer.maxPairedPhonesPerAccount) && answer.maxPairedPhonesPerAccount >= 1) {
      this.maxPairedPhones = Math.min(100, answer.maxPairedPhonesPerAccount)
    }
    const next = new Map<string, RelayAccountRefusal>()
    for (const id of answer.blocked) {
      if (typeof id !== 'string' || id === '') {
        continue
      }
      next.set(
        id,
        answer.blockedReasons?.[id] === 'relay_daily_limit' ? 'relay_daily_limit' : 'studio_plan_required'
      )
    }
    if (typeof answer.requireAppAttestation === 'boolean') {
      this.requireApp = answer.requireAppAttestation
    }
    if (answer.limitExemptHosts) {
      this.exemptHosts = new Set(answer.limitExemptHosts.filter((id) => typeof id === 'string' && id !== ''))
    }
    const added = [...next.keys()].filter((id) => !this.blocked.has(id))
    this.blocked = next
    return added
  }

  blockedReason(userId: string): RelayAccountRefusal | undefined {
    return this.blocked.get(userId)
  }

  // The most live paired phones (relay credentials) one account may hold.
  get maxPairedPhonesPerAccount(): number {
    return this.maxPairedPhones
  }

  // Phones paired to these relay hosts neither need room under the limit nor take any.
  get limitExemptHosts(): ReadonlySet<string> {
    return this.exemptHosts
  }

  deviceLimits(maxShareDevices: number | undefined): PairedPhoneLimit {
    return {
      max: this.maxPairedPhones,
      exemptHosts: this.exemptHosts,
      ...(maxShareDevices === undefined ? {} : { maxShareDevices })
    }
  }
}
