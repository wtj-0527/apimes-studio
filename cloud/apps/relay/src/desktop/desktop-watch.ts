import { DesktopReportError, type postDesktop } from './desktop-report.js'

type Post = (action: 'watch', body: object, signal: AbortSignal) => ReturnType<typeof postDesktop>

// Only rows in a successful answer revoke a session. One request covers every session on the
// relay, so its failure says nothing about any of them. Tickets still bound each session.
export function desktopWatcher<Pair>(
  post: Post,
  pairs: Map<string, Pair>,
  cut: (pair: Pair, code: number) => void
) {
  let current: AbortController | undefined
  let timer: NodeJS.Timeout | undefined
  let attempt = 0
  let held = false
  let stopped = false
  async function watch() {
    if (current || held || !pairs.size || stopped) {
      return
    }
    const controller = new AbortController()
    current = controller
    const snapshot = new Map(pairs)
    let retryMs = 0
    try {
      const { revoked, suspended } = await post(
        'watch',
        { grants: [...snapshot.keys()].map((grantId) => ({ grantId, revision: 1 })) },
        controller.signal
      )
      if (!Array.isArray(revoked) || !Array.isArray(suspended)) {
        throw new Error('invalid watch')
      }
      attempt = 0
      for (const row of [...revoked, ...suspended]) {
        const pair = snapshot.get(row.grantId)
        if (pair) {
          cut(pair, row.revision === 2 ? 4004 : 4003)
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        attempt = Math.min(attempt + 1, 6)
        retryMs = error instanceof DesktopReportError ? Math.min(30000, error.retryMs) : 0
      }
    } finally {
      current = undefined
      held = retryMs > 0
      const delay = Math.min(5000, 250 * 2 ** attempt) * (0.8 + Math.random() * 0.4)
      clearTimeout(timer)
      timer = setTimeout(
        () => {
          held = false
          void watch()
        },
        Math.max(delay, retryMs)
      )
      timer.unref()
    }
  }
  return {
    watch,
    // The next request must include sessions that were just added.
    restart: () => current?.abort(),
    stop() {
      stopped = true
      current?.abort()
      clearTimeout(timer)
    }
  }
}
