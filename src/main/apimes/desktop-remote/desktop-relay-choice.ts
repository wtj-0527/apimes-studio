import { mainSessionFetch } from '../../network/main-session-fetch'
import { isAllowedRelayOrigin } from '../../runtime/mobile-cloud-relay/director/relay-origin-validation'

const FAILURES = 2
const STEADY_MS = 60_000
const PROBE_MS = 60_000
const PROBES = 3
const MAX_PAIRINGS = 256

/** What a ticket's answer says about where the two computers meet. */
export type RelayAnswer = { relayUrl?: unknown; relayAway?: unknown }

const origin = (value: unknown) =>
  typeof value === 'string' && isAllowedRelayOrigin(value) ? value : undefined

/**
 * Which relay one pairing uses. The website names it in each ticket. When only that relay fails
 * this computer, the next request says so, and the website keeps the pair on the usual one a while.
 */
export class DesktopRelayChoice {
  private failures = 0
  private readyAt = 0
  /** The relay this computer reported, until the website stops holding the pair away from it. */
  private reported = false
  private probedAt = 0
  private answering = 0

  /** Sent with every ticket request. */
  request() {
    const relayReach =
      this.failures >= FAILURES ? 'blocked' : this.answering >= PROBES ? 'back' : undefined
    return { relayChoice: 1, ...(relayReach ? { relayReach } : {}) }
  }

  /** The relay to use with this answer's ticket. */
  take(answer: RelayAnswer, usual: string): string {
    const named = origin(answer.relayUrl)
    const away = origin(answer.relayAway)
    if (away) {
      this.reported ||= this.failures >= FAILURES
      this.failures = 0
      if (this.reported) {
        this.probe(away)
      }
    } else {
      this.reported = false
      this.answering = 0
    }
    return named ?? usual
  }

  ready() {
    this.readyAt = performance.now()
  }

  /** The connection to the named relay broke, or never came up, without a word from it. */
  failed() {
    if (this.readyAt && performance.now() - this.readyAt >= STEADY_MS) {
      this.failures = 0
    }
    this.readyAt = 0
    this.failures++
  }

  private probe(url: string) {
    const now = performance.now()
    if (this.answering >= PROBES || (this.probedAt && now - this.probedAt < PROBE_MS)) {
      return
    }
    this.probedAt = now
    void mainSessionFetch(new URL('/health', url), {
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })
      .then((response) => {
        void response.body?.cancel().catch(() => {})
        this.answering = response.ok ? this.answering + 1 : 0
      })
      .catch(() => {
        this.answering = 0
      })
  }
}

// A failed link ends its control, and the next one must know about the failure.
const choices = new Map<string, DesktopRelayChoice>()
export function relayChoice(grantId: string): DesktopRelayChoice {
  const choice = choices.get(grantId) ?? new DesktopRelayChoice()
  choices.delete(grantId)
  choices.set(grantId, choice)
  if (choices.size > MAX_PAIRINGS) {
    choices.delete(choices.keys().next().value!)
  }
  return choice
}
