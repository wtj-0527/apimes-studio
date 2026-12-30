// What this computer keeps, across restarts, of phones opened by sign-in: the ones allowed here,
// and the ones already told of, in a notice and by email.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { isUnreadableError } from '../../shared/secure-storage/secure-file'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

const FILENAME = 'apimes-studio-account-phones.json'
// Of each, the newest.
const MAX_KEPT = 500
const RETRY_FIRST_MS = 2_000
const RETRY_LAST_MS = 60_000

const Saved = lazyZodSchema(() =>
  z.object({
    announced: z.array(z.string()),
    emailed: z.array(z.string()),
    // APIMes: the phones a person allowed here. A file from before has none.
    approved: z
      .array(z.object({ accountId: z.string(), sessionId: z.string(), phoneKey: z.string() }))
      .catch([])
  })
)

type ApprovedPhone = { accountId: string; sessionId: string; phoneKey: string }

export class AccountPhonesStore {
  private readonly path: string
  private approved: z.infer<typeof Saved>['approved'] = []
  private readonly told: Record<'announced' | 'emailed', string[]> = { announced: [], emailed: [] }
  private loaded: Promise<void> | null = null
  private writes: Promise<void> = Promise.resolve()
  // Taken back here, so a file that is read later doesn't allow them again.
  private readonly takenBack = new Set<string>()
  private unsaved = false
  // Whom the file still allows, as last read or written; null while it can't be read.
  private approvedOnDisk: readonly string[] | null = null
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private retryMs = RETRY_FIRST_MS
  private isLoaded = false
  // A file that could not be read is read again, and never written over.
  private unreadable = false

  constructor(userDataPath: string) {
    this.path = join(userDataPath, FILENAME)
  }

  load(): Promise<void> {
    this.loaded ??= readFile(this.path, 'utf8')
      .then((text) => Saved.parse(JSON.parse(text)))
      .then(
        ({ announced, emailed, approved }) => {
          this.unreadable = false
          this.isLoaded = true
          this.approvedOnDisk = approved.map(({ sessionId }) => sessionId)
          this.approved.unshift(
            ...approved.filter(({ sessionId }) => !this.takenBack.has(sessionId))
          )
          this.told.announced.unshift(...announced)
          this.told.emailed.unshift(...emailed)
        },
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') {
            console.warn('[phone-access] could not read the saved phones', error)
          }
          this.unreadable = isUnreadableError(error)
          if (this.unreadable) {
            this.loaded = null
          } else {
            this.isLoaded = true
            this.approvedOnDisk = []
          }
        }
      )
    return this.loaded
  }

  /** Whether a person allowed this very phone here: its account, its sign-in and its key. */
  isApproved(phone: ApprovedPhone): boolean {
    return this.approved.some(
      (each) =>
        each.accountId === phone.accountId &&
        each.sessionId === phone.sessionId &&
        each.phoneKey === phone.phoneKey
    )
  }

  approve({ accountId, sessionId, phoneKey }: ApprovedPhone): Promise<void> {
    this.takenBack.delete(sessionId)
    if (!this.isApproved({ accountId, sessionId, phoneKey })) {
      this.approved = [...this.approved, { accountId, sessionId, phoneKey }].slice(-MAX_KEPT)
    }
    return this.save()
  }

  /** Signing out or switching account forgets whom the old account's person allowed. */
  forgetApproved(keptAccount: string | null): void {
    const kept = this.approved.filter((phone) => phone.accountId === keptAccount)
    if (kept.length < this.approved.length) {
      this.approved = kept
      void this.save()
    }
  }

  /** Removed here, or their sign-ins ended: one that comes back is confirmed here afresh. At once in
   *  memory; resolves once a save was tried. */
  forgetApprovedSessions(sessionIds: readonly string[]): Promise<void> {
    const news = sessionIds.filter((sessionId) => !this.takenBack.has(sessionId))
    news.forEach((sessionId) => this.takenBack.add(sessionId))
    const kept = this.approved.filter((phone) => !sessionIds.includes(phone.sessionId))
    if (kept.length < this.approved.length) {
      this.approved = kept
      return this.save()
    }
    return news.length > 0 && !this.isLoaded ? this.save() : this.writes
  }

  wasTold(how: 'announced' | 'emailed', sessionId: string): boolean {
    return this.told[how].includes(sessionId)
  }

  noteTold(how: 'announced' | 'emailed', sessionId: string): void {
    this.told[how] = [...this.told[how], sessionId].slice(-MAX_KEPT)
    void this.save()
  }

  /** Writes again what an earlier write could not. */
  retrySave(): Promise<void> {
    return this.unsaved ? this.save() : this.writes
  }

  /** Whether a restart still knows this phone was removed; tries the disk once more before it says no. */
  async keptRemoval(sessionId: string): Promise<boolean> {
    const isKept = () => this.approvedOnDisk?.includes(sessionId) === false
    await this.writes
    if (!isKept()) {
      await this.retrySave()
    }
    return isKept()
  }

  /** Before the app quits: what is still unsaved goes once more, and nothing tries after it. */
  async finalSave(): Promise<void> {
    await this.writes
    await this.retrySave()
    clearTimeout(this.retryTimer)
  }

  private retryLater(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.retrySave(), this.retryMs)
    this.retryTimer.unref()
    this.retryMs = Math.min(this.retryMs * 2, RETRY_LAST_MS)
  }

  private save(): Promise<void> {
    this.unsaved = true
    this.writes = this.writes
      .then(() => this.load())
      .then(async () => {
        if (this.unreadable) {
          throw new Error('the saved phones could not be read')
        }
        this.unsaved = false
        const { approved } = this
        // `removed` stays in the file for versions that can't read one without it.
        await writeSecureFileAsync(
          this.path,
          JSON.stringify({ removed: [], approved, ...this.told }),
          {
            durable: 'compatible',
            onPublished: () => (this.approvedOnDisk = approved.map(({ sessionId }) => sessionId))
          }
        )
        clearTimeout(this.retryTimer)
        this.retryMs = RETRY_FIRST_MS
      })
      .catch((error: unknown) => {
        this.unsaved = true
        console.warn('[phone-access] could not save the phones', error)
        this.retryLater()
      })
    return this.writes
  }
}
