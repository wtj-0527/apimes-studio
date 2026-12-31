import { createHash } from 'node:crypto'
import { z } from 'zod'
import { normalizeShareEmail } from '@apimes-cloud/connector-contract'

// Together at most 30 seconds: a kept answer may start a connection just before the next check.
const CACHE_MS = 8000
const CHECK_MS = 20000
const MAX_CACHED = 10000
const MAX_SESSIONS = 200

const answer = z.discriminatedUnion('active', [
  z.object({ active: z.literal(false) }),
  z.object({
    active: z.literal(true),
    userId: z.string().regex(/^[1-9]\d*$/),
    sessionId: z.string().min(1).max(256),
    kind: z.enum(['desktop', 'phone']),
    // account: a computer's sign-in as only this service takes it.
    tokenUse: z.enum(['session', 'phone-pass', 'connector', 'wake', 'account']),
    deviceKey: z.string().optional(),
    // Outside ASCII, lower-casing can turn one address into another person's.
    verifiedEmail: z
      .string()
      .nullable()
      .transform((email) => (email && /^[\x21-\x7e]+$/.test(email) ? normalizeShareEmail(email) : null)),
    displayName: z.string(),
    flags: z.record(z.string(), z.boolean())
  })
])
export type Identity = Extract<z.infer<typeof answer>, { active: true }>
export const SHARING_FLAG = 'bots.teamSharing'
export const PHONES_FLAG = 'mobile.signInWithPass'

/** The sign-in service couldn't be asked: the caller is refused, never let through. */
export class Unavailable extends Error {}

export type IntrospectionConfig = { url: string; key: string; request?: typeof fetch }

/** Asks the sign-in service who a token is, and cuts held connections once their sign-in ends. */
export class Introspection {
  private readonly cache = new Map<string, { identity: Identity | null; until: number }>()
  private readonly held = new Map<string, Set<() => void>>()
  private readonly timer: ReturnType<typeof setInterval>
  private asking = false

  constructor(
    private readonly config: IntrospectionConfig,
    /** More sessions to ask about each round, what to do with those that ended, and each fresh answer. */
    private readonly also: {
      sessions: () => string[]
      ended: (ids: string[]) => void
      seen: (identity: Identity) => void
    } = { sessions: () => [], ended: () => {}, seen: () => {} },
    private readonly failed?: () => void
  ) {
    if (!/^http:\/\/(127\.0\.0\.1|\[::1\])(:\d+)?\//.test(config.url) || config.key.length < 32) {
      throw new Error('Invalid introspection configuration')
    }
    this.timer = setInterval(() => void this.checkSessions(), CHECK_MS)
    this.timer.unref()
  }
  close() {
    clearInterval(this.timer)
  }

  private async post(body: object): Promise<unknown> {
    try {
      const response = await (this.config.request ?? fetch)(this.config.url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.key}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ v: 1, ...body }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      })
      if (response.status !== 200) {
        throw new Unavailable()
      }
      return await response.json()
    } catch {
      throw new Unavailable()
    }
  }

  /** Who this token is, or null when it no longer counts. Throws Unavailable. */
  async identify(token: string): Promise<Identity | null> {
    const key = createHash('sha256').update(token).digest('base64url')
    const now = Date.now()
    const kept = this.cache.get(key)
    if (kept && kept.until > now) {
      return kept.identity
    }
    const read = answer.safeParse(await this.post({ token }))
    if (!read.success) {
      throw new Unavailable()
    }
    const identity = read.data.active ? read.data : null
    if (identity) {
      this.also.seen(identity)
    }
    if (this.cache.size >= MAX_CACHED) {
      this.cache.clear()
    }
    // Without a verified email it isn't kept, so verifying one shows the invites at the next read.
    if (identity?.verifiedEmail === null) {
      this.cache.delete(key)
    } else {
      this.cache.set(key, { identity, until: now + CACHE_MS })
    }
    return identity
  }

  /** Calls `cut` once the session ends; returns the release. */
  hold(session: string, cut: () => void): () => void {
    const cuts = this.held.get(session) ?? new Set()
    this.held.set(session, cuts.add(cut))
    return () => {
      cuts.delete(cut)
      if (!cuts.size && this.held.get(session) === cuts) {
        this.held.delete(session)
      }
    }
  }

  /** Which of these sessions have ended. Throws Unavailable. */
  async ended(sessions: readonly string[]): Promise<string[]> {
    const found: string[] = []
    for (let i = 0; i < sessions.length; i += MAX_SESSIONS) {
      const asked = sessions.slice(i, i + MAX_SESSIONS)
      const read = z
        .object({ ended: z.array(z.string()) })
        .safeParse(await this.post({ sessionIds: asked }))
      if (!read.success) {
        throw new Unavailable()
      }
      found.push(...read.data.ended.filter((id) => asked.includes(id)))
    }
    return found
  }

  /** Which of these teammates an owner's shares may reach without the relay now, and which accounts are
   *  gone. Never kept: the host's permit is what a change here has to end. Throws Unavailable. */
  async shareAccess(shareOwner: string, accountIds: readonly string[]) {
    const read = z
      .object({ direct: z.array(z.string()), inactive: z.array(z.string()) })
      .safeParse(await this.post({ shareOwner, accountIds }))
    if (!read.success) {
      throw new Unavailable()
    }
    return read.data
  }

  async checkSessions() {
    if (this.asking) {
      return
    }
    this.asking = true
    try {
      const sessions = [...new Set([...this.held.keys(), ...this.also.sessions()])]
      const ended = sessions.length ? await this.ended(sessions) : []
      for (const [key, { identity }] of this.cache) {
        if (identity && ended.includes(identity.sessionId)) {
          this.cache.delete(key)
        }
      }
      for (const id of ended) {
        this.cut(id)
      }
      if (ended.length) {
        this.also.ended(ended)
      }
    } catch {
      // A short outage of the sign-in service cuts no one off: the next round asks again.
      this.failed?.()
    } finally {
      this.asking = false
    }
  }
  private cut(session: string) {
    for (const cut of [...(this.held.get(session) ?? [])]) {
      cut()
    }
  }
}
