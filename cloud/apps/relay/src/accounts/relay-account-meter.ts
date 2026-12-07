// APIMes Studio subscription on the relay: per account (the relay token's subject, the APIMes
// user id) it counts the bytes forwarded between phones and desktops and enforces what APIMes
// answered to the last report: the phone limit and the accounts to block (no live subscription,
// or the day's traffic cap reached). APIMes is the authority; the relay only applies its answer.

export const RELAY_DEFAULT_MAX_PHONES_PER_ACCOUNT = 5

export type RelayAccountRefusal = 'studio_plan_required' | 'relay_daily_limit' | 'too_many_phones'

export type RelayAccountAnswer = {
  maxPhonesPerAccount: number
  blocked: readonly string[]
  // Why each blocked account is blocked; missing = no subscription.
  blockedReasons?: Readonly<Record<string, string>>
  nextReportSeconds?: number
}

export class RelayAccountMeter {
  private bytes = new Map<string, number>()
  private blocked = new Map<string, RelayAccountRefusal>()
  private maxPhones: number

  constructor(maxPhonesPerAccount = RELAY_DEFAULT_MAX_PHONES_PER_ACCOUNT) {
    this.maxPhones = maxPhonesPerAccount
  }

  // May this account attach one more phone, with `phonesNow` already attached?
  admitPhone(userId: string, phonesNow: number): RelayAccountRefusal | null {
    const blocked = this.blocked.get(userId)
    if (blocked) {
      return blocked
    }
    if (phonesNow >= this.maxPhones) {
      return 'too_many_phones'
    }
    return null
  }

  addBytes(userId: string, bytes: number): void {
    if (!(bytes > 0)) {
      return
    }
    this.bytes.set(userId, (this.bytes.get(userId) ?? 0) + bytes)
  }

  // The bytes since the last report; give them back with restoreBytes when the report fails.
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
    if (Number.isInteger(answer.maxPhonesPerAccount) && answer.maxPhonesPerAccount >= 1) {
      this.maxPhones = Math.min(100, answer.maxPhonesPerAccount)
    }
    const next = new Map<string, RelayAccountRefusal>()
    for (const id of answer.blocked) {
      if (typeof id !== 'string' || id === '') {
        continue
      }
      next.set(id, answer.blockedReasons?.[id] === 'relay_daily_limit' ? 'relay_daily_limit' : 'studio_plan_required')
    }
    const added = [...next.keys()].filter((id) => !this.blocked.has(id))
    this.blocked = next
    return added
  }

  blockedReason(userId: string): RelayAccountRefusal | undefined {
    return this.blocked.get(userId)
  }

  get maxPhonesPerAccount(): number {
    return this.maxPhones
  }
}
