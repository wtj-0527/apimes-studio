import {
  ConnectorSharePermitsSchema,
  MAX_SHARE_PERMITS,
  SHARE_PERMITS_PATH,
  type ConnectorSharePermits
} from '#shared/connector-share-contract'
import type { BotShareGrant } from '../../runtime/rpc/server/pairing/bot-share-device-store'

const ASK_MS = 10_000
// Nobody could go direct, so only a gone account is looked for: inside 30 seconds even if one ask is lost.
const ASK_IDLE_MS = 15_000
// A teammate's Orca that connects again and again can't use up the owner's calls.
const ASK_GAP_MS = 1_000
const ASK_TIMEOUT_MS = 8_000
/** From when it was asked for: with one ask lost, a direct route still ends inside 30 seconds. */
export const PERMIT_MS = 25_000

type Cloud = {
  call: (
    path: string,
    body: unknown,
    schema: typeof ConnectorSharePermitsSchema,
    options: { method: 'POST'; timeoutMs: number }
  ) => Promise<{ ok: true; value: ConnectorSharePermits } | { ok: false }>
}
type Follower = { grant: BotShareGrant; changed: () => void; direct: boolean }

/**
 * Whether each connected teammate may be reached without the relay now, asked of the cloud while they
 * are connected. No answer lets a permit run out; only a plain "that account is gone" closes them.
 */
export class ShareDirectPermits {
  private readonly followers = new Set<Follower>()
  private readonly until = new Map<string, number>()
  // Accounts found gone: a connection of theirs ends at once, and asks whether that still holds.
  private readonly gone = new Map<string, BotShareGrant>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private expiry: ReturnType<typeof setTimeout> | undefined
  private asking = false
  private askedAt = -Infinity
  private dueAt = Infinity
  private again = false
  private unanswered = false
  private stopWatching?: () => void

  constructor(
    private readonly host: {
      cloud: () => Cloud | null
      shareIdOf: (grant: BotShareGrant) => string | null
      /** Closes every connection of a teammate whose account is gone. */
      end: (accountId: string) => void
      /** Whether the owner allows direct routes on this computer; it may change at any time. */
      allowed?: () => boolean
      onAllowed?: (listener: () => void) => () => void
    }
  ) {}

  private get allowed(): boolean {
    return this.host.allowed?.() !== false
  }

  permitted(grant: BotShareGrant): boolean {
    const shareId = this.allowed ? this.host.shareIdOf(grant) : null
    return shareId !== null && (this.until.get(shareId) ?? 0) > performance.now()
  }

  /**
   * Asks about `grant` for as long as it is followed; `changed` may mean more or less is permitted.
   * `direct`: whether both ends could go direct at all.
   */
  follow(grant: BotShareGrant, changed: () => void, direct: boolean): () => void {
    const follower = { grant, changed, direct }
    this.stopWatching ??= this.host.onAllowed?.(() => this.tell())
    this.followers.add(follower)
    if (this.gone.has(grant.accountId)) {
      // After the sign-in that is under way.
      setTimeout(() => this.gone.has(grant.accountId) && this.host.end(grant.accountId), 0)
    }
    this.askIn(this.gone.has(grant.accountId) ? ASK_MS : ASK_GAP_MS)
    return () => {
      this.followers.delete(follower)
      if (!this.followers.size) {
        // An account found gone is still asked about once more, or it could never come back.
        if (!this.gone.size) {
          this.stopAsking()
        }
        this.stopWatching?.()
        this.stopWatching = undefined
        clearTimeout(this.expiry)
        this.until.clear()
      }
    }
  }

  /** Asks now, or once `gap` has passed since the last ask. */
  private askIn(gap: number): void {
    const at = Math.max(performance.now(), this.askedAt + gap)
    if (at >= this.dueAt) {
      return
    }
    this.stopAsking()
    this.dueAt = at
    this.timer = setTimeout(() => {
      this.dueAt = Infinity
      void this.ask()
    }, at - performance.now())
    this.timer.unref?.()
  }

  private stopAsking(): void {
    clearTimeout(this.timer)
    this.dueAt = Infinity
  }

  private async ask(): Promise<void> {
    if (this.asking) {
      this.again = true
      return
    }
    this.asking = true
    this.again = false
    this.unanswered = false
    this.askedAt = performance.now()
    const accounts = new Map<string, BotShareGrant>()
    const grants = [...this.gone.values(), ...[...this.followers].map(({ grant }) => grant)]
    for (const grant of grants) {
      const shareId = this.host.shareIdOf(grant)
      if (shareId) {
        accounts.set(shareId, grant)
      } else {
        this.gone.delete(grant.accountId)
      }
    }
    const ids = [...accounts.keys()]
    const groups = Array.from({ length: Math.ceil(ids.length / MAX_SHARE_PERMITS) }, (_, i) =>
      ids.slice(i * MAX_SHARE_PERMITS, (i + 1) * MAX_SHARE_PERMITS)
    )
    await Promise.all(groups.map((shareIds) => this.askFor(shareIds, accounts)))
    this.asking = false
    if (this.followers.size) {
      const direct = this.allowed && [...this.followers].some((follower) => follower.direct)
      const pace = direct || this.unanswered ? ASK_MS : ASK_IDLE_MS
      this.askIn(this.again ? ASK_GAP_MS : pace)
    }
  }

  private async askFor(
    shareIds: string[],
    accounts: ReadonlyMap<string, BotShareGrant>
  ): Promise<void> {
    const until = performance.now() + PERMIT_MS
    const answer = await this.host
      .cloud()
      ?.call(SHARE_PERMITS_PATH, { v: 1, shareIds }, ConnectorSharePermitsSchema, {
        method: 'POST',
        timeoutMs: ASK_TIMEOUT_MS
      })
      .catch(() => null)
    if (!answer?.ok) {
      this.unanswered = true
      return
    }
    for (const shareId of shareIds) {
      const share = answer.value.shares.find((entry) => entry.shareId === shareId)
      if (share?.direct) {
        this.until.set(shareId, until)
      } else {
        this.until.delete(shareId)
      }
      const grant = accounts.get(shareId)!
      if (share?.guestActive === false) {
        this.gone.set(grant.accountId, grant)
      } else if (share) {
        this.gone.delete(grant.accountId)
      }
    }
    for (const accountId of this.gone.keys()) {
      this.host.end(accountId)
    }
    this.tell()
  }

  private tell(): void {
    clearTimeout(this.expiry)
    const now = performance.now()
    const next = Math.min(...[...this.until.values()].filter((until) => until > now))
    if (Number.isFinite(next)) {
      this.expiry = setTimeout(() => this.tell(), next - now + 1)
      this.expiry.unref?.()
    }
    for (const { changed } of this.followers) {
      changed()
    }
  }
}
