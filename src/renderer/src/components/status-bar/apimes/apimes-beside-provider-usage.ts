// APIMes fork layer (docs/apimes/FORK.md): the APIMes Token Plan stands in for the usage of the agents
// APIMes runs (Claude, Codex). Providers it doesn't cover, such as a DeepSeek API balance or a
// MiniMax plan, keep upstream's usage chips beside the plans.
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'

/** Usage the APIMes plans already show. */
const APIMES_PLAN_PROVIDERS: ReadonlySet<string> = new Set(['claude', 'codex'])

type UsageRow = {
  rosterProviders: ProviderRateLimits[]
  hasVisibleUsageMeters: boolean
  isEmptyUsageState: boolean
  showEmptyUsageCta: boolean
}

/** The status bar controller with only the providers the APIMes plans don't cover; null when none
 *  is shown. Upstream's "set up usage" prompt stays off: APIMes sign-in is the usage setup here. */
export function usageBesideApimes<C extends UsageRow>(controller: C): C | null {
  const rosterProviders = controller.rosterProviders.filter(
    (p) => !APIMES_PLAN_PROVIDERS.has(p.provider)
  )
  if (rosterProviders.length === 0) {
    return null
  }
  return {
    ...controller,
    rosterProviders,
    hasVisibleUsageMeters: true,
    isEmptyUsageState: false,
    showEmptyUsageCta: false
  }
}
