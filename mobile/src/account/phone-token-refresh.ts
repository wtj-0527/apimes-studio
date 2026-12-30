import { AMBIGUOUS_REFRESH_REPLAY_DELAY_MS } from '../../../src/shared/orca-profiles/refresh-replay-delay'
import { holdBackgroundTime } from '../../modules/apimes-mobile-web-shell/src/background-time'
import type { PhoneAccountStore } from './phone-account-store'
import type { SignInService } from './sign-in-service'

// With the pauses and the time a request may take, the last one starts within a minute of the first.
const REPLAYS = 2

/** Replaces the sign-in's tokens, one request at a time, and asks again when an answer is lost. */
export function phoneTokenRefresh(
  service: SignInService,
  store: PhoneAccountStore,
  onEnded: () => void
) {
  let refreshing: Promise<void> | null = null
  let unanswered: string | null = null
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
    const release = holdBackgroundTime()
    await first
    for (let replay = 0; replay < REPLAYS && isUnanswered() && !stopped; replay++) {
      await new Promise((resolve) => setTimeout(resolve, AMBIGUOUS_REFRESH_REPLAY_DELAY_MS))
      if (isUnanswered() && !stopped) {
        await run()
      }
    }
    replaying = false
    release()
  }

  return {
    run,
    isUnanswered,
    /** Back in the app, a request from before may only now turn out lost. */
    replayUnanswered: async (): Promise<void> => {
      await refreshing
      if (isUnanswered()) {
        await run()
      }
    },
    start: (): (() => void) => {
      stopped = false
      return () => {
        stopped = true
      }
    }
  }
}
