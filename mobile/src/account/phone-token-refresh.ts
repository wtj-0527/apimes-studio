import { AMBIGUOUS_REFRESH_REPLAY_DELAY_MS } from '../../../src/shared/orca-profiles/refresh-replay-delay'
import { holdBackgroundTime } from '../../modules/apimes-mobile-web-shell/src/background-time'
import { subscribeConnectionRevival } from '../diagnostics/connection/connection-revival-signal'
import { holdBackgroundTimers } from '../platform/background-timers'
import type { PhoneAccountStore } from './phone-account-store'
import type { SignInService } from './sign-in-service'

// The service may take a replaced token for no more than a minute. The last replay leaves time to get there.
const REPLAY_LIMIT_MS = 60_000
const LAST_REPLAY_MS = 50_000
// The last replay may take the 15 s a request has.
const ANDROID_HOLD_MS = 70_000

/** Replaces the sign-in's tokens, one request at a time, and asks again when an answer is lost. */
export function phoneTokenRefresh(
  service: SignInService,
  store: PhoneAccountStore,
  onEnded: () => void
) {
  let refreshing: Promise<void> | null = null
  let unanswered: string | null = null
  let triedAt = 0
  let replaying = false
  let stopped = false

  const isUnanswered = () =>
    unanswered !== null && unanswered === store.current.session?.refreshToken

  async function spend(): Promise<void> {
    // The service answers a replaced token again only while the tokens it gave for it are unused, and only
    // for a limited time. So new tokens are stored before any use, and a lost answer is asked for again soon.
    await store.settle()
    const before = store.current.session
    const after = before && (await service.refresh(before))
    // Signed out meanwhile: that ended what this answer holds too.
    if (!after || after === 'unavailable' || store.current.session !== before) {
      return
    }
    if (after === 'unanswered') {
      unanswered = before.refreshToken
      return
    }
    const change =
      after === 'ended' ? { session: null, endedByService: true as const } : { session: after }
    await store.change(change).catch(() => {})
    if (after === 'ended') {
      onEnded()
    }
  }

  function run(): Promise<void> {
    if (!refreshing) {
      refreshing = spend()
        .catch(() => {})
        .finally(() => {
          refreshing = null
          triedAt = Date.now()
        })
      if (!replaying) {
        void seeThrough(refreshing)
      }
    }
    return refreshing
  }

  /** Callers have only the first try to wait for. */
  async function seeThrough(first: Promise<void>): Promise<void> {
    replaying = true
    const startedAt = Date.now()
    const release = holdBackgroundTime()
    // Not left to the window a kept connection happens to have open: that one is far shorter.
    const releaseTimers = holdBackgroundTimers(ANDROID_HOLD_MS)
    try {
      await first
      while (isUnanswered() && !stopped) {
        const lastAt = startedAt + LAST_REPLAY_MS
        const dueAt = Math.min(triedAt + AMBIGUOUS_REFRESH_REPLAY_DELAY_MS, lastAt)
        // Timers stand still while the app is suspended; its return asks again.
        if (triedAt >= lastAt || Date.now() >= startedAt + REPLAY_LIMIT_MS) {
          break
        }
        const waitMs = dueAt - Date.now()
        await (waitMs > 0 ? new Promise((resolve) => setTimeout(resolve, waitMs)) : run())
      }
    } finally {
      replaying = false
      release()
      releaseTimers()
    }
  }

  /** Back in the app or on a network, a request from before may only now turn out lost. */
  async function replayUnanswered(): Promise<void> {
    await refreshing
    if (isUnanswered()) {
      await run()
    }
  }

  return {
    run,
    isUnanswered,
    replayUnanswered,
    start: (): (() => void) => {
      stopped = false
      const unsubscribe = subscribeConnectionRevival((reason) => {
        if (reason === 'network-change') {
          void replayUnanswered()
        }
      })
      return () => {
        stopped = true
        unsubscribe()
      }
    }
  }
}
