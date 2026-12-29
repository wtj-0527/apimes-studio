import { z } from 'zod'
import type { ConnectedAccounts } from '../connections/host-session-close.js'

type AccountApi = { url: string; secret: string }
export const ENDED_SESSIONS_CHECK_MS = 20_000
export const ENDED_SESSIONS_BATCH = 500
const ROUNDS_PER_SUMMARY = 3
const ASK_TIMEOUT_MS = 5_000
// Outlives every relay token that names the session (15 min), so none of them connects again.
export const ENDED_SESSION_KEEP_MS = 20 * 60_000
const MAX_REMEMBERED = 50_000

/** Which of these account sessions have ended. Rejects when APIMes could not say. */
export async function askEndedSessions(
  api: AccountApi,
  sessionIds: readonly string[],
  request: typeof fetch = fetch
): Promise<string[]> {
  const response = await request(new URL('./ended-sessions', api.url), {
    method: 'POST',
    redirect: 'manual',
    headers: { authorization: `Bearer ${api.secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionIds }),
    signal: AbortSignal.timeout(ASK_TIMEOUT_MS)
  })
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`status ${response.status}`)
  }
  const { ended } = z.object({ ended: z.array(z.string()) }).parse(await response.json())
  const asked = new Set(sessionIds)
  return ended.filter((id) => asked.has(id))
}

// `computers` and `named` (those whose token names a session) are the latest round's.
const emptyTotals = () => ({ computers: 0, named: 0, rounds: 0, answered: 0, failed: 0, closed: 0, askMsMax: 0 })

/** Ends the connections of computers whose account session ended, and keeps their tokens out. */
export class EndedSessions {
  private readonly remembered = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private asking = false
  private failing = false
  private totals = emptyTotals()

  constructor(private readonly now: () => number = Date.now) {}

  has(sessionId: string | undefined): boolean {
    return sessionId !== undefined && (this.remembered.get(sessionId) ?? 0) > this.now()
  }

  /** The verifier, refusing the tokens of ended sessions too. */
  guard<Claims extends { sid?: string }>(
    verify: (token: string) => Promise<Claims | null>
  ): (token: string) => Promise<Claims | null> {
    return async (token) => {
      const claims = await verify(token)
      return claims && !this.has(claims.sid) ? claims : null
    }
  }

  start(
    api: AccountApi,
    connected: () => ConnectedAccounts,
    close: (ended: ReadonlySet<string>) => number
  ): void {
    this.timer = setInterval(() => void this.check(api, connected, close), ENDED_SESSIONS_CHECK_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
    }
    this.timer = null
  }

  private async check(
    api: AccountApi,
    connected: () => ConnectedAccounts,
    close: (ended: ReadonlySet<string>) => number
  ): Promise<void> {
    if (this.asking) {
      return
    }
    this.asking = true
    let failure: unknown = null
    try {
      const { computers, named, sessionIds } = connected()
      Object.assign(this.totals, { computers, named })
      for (let i = 0; i < sessionIds.length; i += ENDED_SESSIONS_BATCH) {
        const askedAt = performance.now()
        try {
          const ended = await askEndedSessions(api, sessionIds.slice(i, i + ENDED_SESSIONS_BATCH))
          this.remember(ended)
          const closed = ended.length ? close(new Set(ended)) : 0
          this.totals.answered++
          this.totals.closed += closed
          if (closed) {
            console.warn(JSON.stringify({ event: 'apimes_relay_sessions_ended', closed }))
          }
        } catch (error) {
          // No answer ends nothing: the next round asks again, and tokens still expire on their own.
          failure ??= error
          this.totals.failed++
        } finally {
          this.totals.askMsMax = Math.max(this.totals.askMsMax, Math.round(performance.now() - askedAt))
        }
      }
    } catch (error) {
      failure = error
    } finally {
      this.asking = false
    }
    this.report(failure)
    this.summarize()
  }

  /** One line a minute, also when there was nobody to ask about. Counts only. */
  private summarize(): void {
    if (++this.totals.rounds < ROUNDS_PER_SUMMARY) {
      return
    }
    console.log(JSON.stringify({ event: 'apimes_relay_session_checks', ...this.totals }))
    this.totals = emptyTotals()
  }

  private remember(ended: readonly string[]): void {
    const now = this.now()
    for (const [id, until] of this.remembered) {
      if (until > now && this.remembered.size < MAX_REMEMBERED) {
        break
      }
      this.remembered.delete(id)
    }
    for (const id of ended) {
      this.remembered.delete(id)
      this.remembered.set(id, now + ENDED_SESSION_KEEP_MS)
    }
  }

  private report(error: unknown): void {
    if (this.failing === (error !== null)) {
      return
    }
    this.failing = error !== null
    console.warn(
      JSON.stringify({
        event: 'apimes_relay_session_check',
        ok: !this.failing,
        ...(error instanceof Error ? { cause: /^status \d+$/.test(error.message) ? error.message : error.name } : {})
      })
    )
  }
}
