// What happens around a phone opened by sign-in: the person is told of it once. Removed here, it is
// confirmed afresh when it asks again; listed by Orca Cloud as ended, it may no longer ask.
import { MAX_REMOVED_SESSIONS } from '../../shared/connector-computer-contract'
import type { AccountPhone } from '../runtime/rpc/server/pairing/device-entry'
import type { AccountPhonesStore } from './account-phones-store'

// The sign-in service tries a failed email again no sooner than this.
const REPORT_AGAIN_MS = 60_000

export class SignedInPhones {
  // As Orca Cloud last listed them.
  private listed: readonly string[] = []
  private keptAccount: string | null = null
  // When each phone was last reported, on the clock that doesn't step.
  private readonly reportedAt = new Map<string, number>()

  constructor(
    private readonly deps: {
      store: AccountPhonesStore
      signedInAccount: () => string | null
      /** Tells the sign-in service a phone opened this computer; true once its email needs no more. */
      reportOpened: (sessionId: string) => Promise<boolean>
      /** Cuts these sign-ins' phones off and removes their pairings. */
      endPhones: (sessionIds: readonly string[]) => void
      /** Removes the pairings of phones opened with any account but this one. */
      forgetPhones: (keptAccount: string | null) => void
    }
  ) {}

  load(): Promise<void> {
    return this.deps.store.load()
  }

  sessionIds(): readonly string[] {
    return this.listed
  }

  /** Signing out or switching account takes the old account's phones off this computer. */
  keepOnly(account: string | null): void {
    this.deps.forgetPhones(account)
    this.keptAccount = account
    const { store } = this.deps
    void store.load().then(() => store.forgetApproved(this.keptAccount))
  }

  /** Phone sign-in was turned off: once on again, each phone is confirmed here afresh. Its pairing goes
   *  too, which is what tells the phone to ask again. */
  forgetAllowed(): void {
    const { forgetPhones, store } = this.deps
    forgetPhones(null)
    void store.load().then(() => store.forgetApproved(null))
  }

  heard(listed: readonly string[]): void {
    // A full list leaves the oldest out. With none heard of before, one may have ended unheard.
    if (
      listed.length === MAX_REMOVED_SESSIONS &&
      !listed.some((sessionId) => this.listed.includes(sessionId))
    ) {
      this.deps.forgetPhones(null)
    }
    this.listed = listed
    // The cloud's switch may be off and on again before this computer hears of it.
    void this.deps.store.forgetApprovedSessions(listed)
    // A removal whose cleanup failed is tried again.
    if (listed.length > 0) {
      this.deps.endPhones(listed)
    }
  }

  /** Takes a phone off this computer only: cut off at once, and confirmed here afresh if it asks again.
   *  Resolves to whether that outlives a restart yet; if not, saving it is tried until it does. */
  remove({ sessionId }: AccountPhone): Promise<boolean> {
    const { store } = this.deps
    void store.forgetApprovedSessions([sessionId])
    this.deps.endPhones([sessionId])
    return store.keptRemoval(sessionId)
  }

  /** Writes again what an earlier write could not. */
  retrySave(): void {
    void this.deps.store.retrySave()
  }

  finalSave(): Promise<void> {
    return this.deps.store.finalSave()
  }

  /** Whether to show a notice of this phone: once per sign-in, though it may open this computer again. */
  async announceOnce({ sessionId }: AccountPhone): Promise<boolean> {
    const { store } = this.deps
    await store.load()
    const first = !store.wasTold('announced', sessionId)
    if (first) {
      store.noteTold('announced', sessionId)
    }
    return first
  }

  /** The sign-in service emails the person once per phone. Asked when the phone is let in, at most
   *  once a minute, until it says that is done. */
  async letIn({ accountId, sessionId }: AccountPhone): Promise<void> {
    const { reportOpened, signedInAccount, store } = this.deps
    await store.load()
    const now = performance.now()
    if (
      signedInAccount() !== accountId ||
      store.wasTold('emailed', sessionId) ||
      now - (this.reportedAt.get(sessionId) ?? -Infinity) < REPORT_AGAIN_MS
    ) {
      return
    }
    this.reportedAt.set(sessionId, now)
    if (await reportOpened(sessionId)) {
      store.noteTold('emailed', sessionId)
    }
  }
}
