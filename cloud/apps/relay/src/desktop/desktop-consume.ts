import { setTimeout as delay } from 'node:timers/promises'
import { DesktopReportError, temporary, type postDesktop } from './desktop-report.js'

type Post = (
  action: 'consume',
  body: object,
  signal?: AbortSignal
) => ReturnType<typeof postDesktop>

// Retries renewals of an established session only, and never past the given time.
export function desktopConsumer(
  post: Post,
  failed: (error: unknown, replayed: boolean) => void = () => {}
) {
  let current: AbortController | undefined
  let started = 0
  let retryAt = 0
  let tries = 0
  let heldUntil = 0
  return {
    busy: () => current !== undefined,
    // The service asked for a longer wait than this ticket allows.
    held: (until: number) => heldUntil >= until,
    recent: () => performance.now() - started < 1500,
    cancel() {
      current?.abort()
      current = undefined
    },
    async run(ticket: string, exp: number, until?: number) {
      const attempt = new AbortController()
      current = attempt
      started = performance.now()
      let unclear = false
      try {
        for (;;) {
          const wait = retryAt - performance.now()
          if (wait > 0) {
            await delay(wait, undefined, { signal: attempt.signal })
          }
          const start = performance.now()
          // Replacing an attempt must not reset the pace.
          retryAt = start + 250
          try {
            const { serverNow } = await post('consume', { ticket }, attempt.signal)
            if (attempt.signal.aborted) {
              return undefined
            }
            tries = 0
            return start + exp * 1000 - serverNow
          } catch (error) {
            if (attempt.signal.aborted) {
              return undefined
            }
            // An unanswered attempt may have spent the ticket, so a replay is not a refusal.
            const replayed =
              unclear && error instanceof DesktopReportError && error.status === 409
            failed(error, replayed)
            if (replayed) {
              return undefined
            }
            if (until === undefined || !temporary(error)) {
              throw error
            }
            const denied = error instanceof DesktopReportError ? error : undefined
            unclear ||= denied?.status !== 429 && denied?.status !== 401
            const backoff = Math.min(1000, 250 * 2 ** tries++) * (0.8 + Math.random() * 0.4)
            heldUntil = performance.now() + (denied?.retryMs ?? 0)
            retryAt = Math.max(performance.now() + backoff, heldUntil)
            if (retryAt >= until) {
              return undefined
            }
          }
        }
      } catch (error) {
        if (attempt.signal.aborted) {
          return undefined
        }
        throw error
      } finally {
        if (current === attempt) {
          current = undefined
        }
      }
    }
  }
}
