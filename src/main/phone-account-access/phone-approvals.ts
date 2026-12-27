// Who may open this computer by sign-in: only a phone a person allowed here. The computer decides;
// the cloud and the phone only hear the answer.
import {
  phoneConfirmDigits,
  type PhoneApproval,
  type PhoneConfirmRefusal
} from '#shared/apimes/phone-confirm'
import type { AccountPhonesStore } from './account-phones-store'
import type { PhonePass } from './phone-pass-verifier'

const DECIDE_WITHIN_MS = 2 * 60_000
// Our own "nobody answered" must reach the cloud before the request expires there.
const ANSWER_MARGIN_MS = 8_000
// A declined phone that asks again at once does not bring the question straight back.
const DECLINED_FOR_MS = 30_000

type Asked = PhoneApproval & {
  phone: PhonePass
  outcome: 'waiting' | 'approved' | PhoneConfirmRefusal
  timer: ReturnType<typeof setTimeout> | null
}

const samePhone = (one: PhonePass, other: PhonePass): boolean =>
  one.sessionId === other.sessionId && one.phoneKey === other.phoneKey

export class PhoneApprovals {
  private readonly asked = new Map<string, Asked>()
  // By sign-in, on the clock that doesn't step.
  private readonly declinedAt = new Map<string, number>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly store: Pick<AccountPhonesStore, 'isApproved' | 'approve'>,
    /** Someone answered, or nobody did in time: the phone can be told. */
    private readonly settled: () => void = () => {}
  ) {}

  isApproved(phone: PhonePass): boolean {
    return this.store.isApproved(phone)
  }

  /** Whether this phone may be let in now; asks the person when nobody has yet. */
  verdict(
    request: { requestId: string; phoneName: string | null; leftMs: number },
    phone: PhonePass
  ): 'waiting' | 'approved' | PhoneConfirmRefusal {
    const known = this.asked.get(request.requestId)
    // A request this phone replaced with a newer one stays ended, even once the phone is allowed.
    if (known && samePhone(known.phone, phone) && known.outcome === 'confirm_timeout') {
      return known.outcome
    }
    if (this.isApproved(phone)) {
      return 'approved'
    }
    if (known) {
      // Someone else's key under a request already asked about is a new phone, never the allowed one.
      return known.phone.phoneKey === phone.phoneKey && known.outcome !== 'approved'
        ? known.outcome
        : 'confirm_declined'
    }
    const declinedAt = this.declinedAt.get(phone.sessionId) ?? -Infinity
    if (performance.now() - declinedAt < DECLINED_FOR_MS) {
      return 'confirm_declined'
    }
    const waitMs = Math.min(DECIDE_WITHIN_MS, request.leftMs - ANSWER_MARGIN_MS)
    if (waitMs <= 0) {
      return 'confirm_timeout'
    }
    const { phoneName, requestId } = request
    // One question per phone, with the number it shows now.
    for (const [older, asked] of this.asked) {
      if (samePhone(asked.phone, phone)) {
        this.settle(older, 'confirm_timeout')
      }
    }
    const timer = setTimeout(() => this.settle(requestId, 'confirm_timeout'), waitMs)
    timer.unref?.()
    this.asked.set(requestId, {
      requestId,
      phoneName,
      digits: phoneConfirmDigits(phone.phoneKey, requestId),
      phone,
      outcome: 'waiting',
      timer
    })
    this.changed()
    return 'waiting'
  }

  pending(): PhoneApproval[] {
    return [...this.asked.values()]
      .filter(({ outcome }) => outcome === 'waiting')
      .map(({ requestId, phoneName, digits }) => ({ requestId, phoneName, digits }))
  }

  /** False when nobody is waiting under that id anymore. */
  answer(requestId: string, allow: boolean): boolean {
    const asked = this.asked.get(requestId)
    if (asked?.outcome !== 'waiting') {
      return false
    }
    if (allow) {
      void this.store.approve(asked.phone)
    } else {
      this.declinedAt.set(asked.phone.sessionId, performance.now())
    }
    this.settle(requestId, allow ? 'approved' : 'confirm_declined')
    return true
  }

  /** Drops every request the cloud no longer lists. */
  keepOnly(requestIds: ReadonlySet<string>): void {
    let shown = false
    for (const [requestId, { outcome, timer }] of this.asked) {
      if (!requestIds.has(requestId)) {
        clearTimeout(timer ?? undefined)
        this.asked.delete(requestId)
        shown ||= outcome === 'waiting'
      }
    }
    if (shown) {
      this.changed()
    }
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private settle(requestId: string, outcome: Asked['outcome']): void {
    const asked = this.asked.get(requestId)
    if (asked?.outcome === 'waiting') {
      clearTimeout(asked.timer ?? undefined)
      asked.outcome = outcome
      this.changed()
      this.settled()
    }
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}
