// APIMes fork layer (docs/apimes/FORK.md): the APIMes Token Plan stands in for the usage of the agents
// APIMes runs (Claude, Codex). Providers it doesn't cover, such as a DeepSeek API balance or a
// MiniMax plan, keep upstream's usage chips beside the plans.
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { StatusBarController } from '../composition/use-status-bar-controller'

/** Usage the APIMes plans already show. */
const APIMES_PLAN_PROVIDERS: ReadonlySet<string> = new Set(['claude', 'codex'])

type UsageRow = Pick<
  StatusBarController,
  | 'answeredUsageProviders'
  | 'expectedUsageProviders'
  | 'pendingUsageProviders'
  | 'rosterProviders'
  | 'usageMenuOpen'
> & { usageMachine: Pick<StatusBarController['usageMachine'], 'pickedHostId'> }

const besideApimes = (provider: ProviderRateLimits['provider']): boolean =>
  !APIMES_PLAN_PROVIDERS.has(provider)

/** The status bar controller with only the providers the APIMes plans don't cover; null when none
 *  is shown. Upstream's "set up usage" prompt stays off: APIMes sign-in is the usage setup here. */
export function usageBesideApimes<C extends UsageRow>(
  controller: C
): (C & { isEmptyUsageState: false; showEmptyUsageCta: false; usageSurface: 'menu' }) | null {
  const answeredUsageProviders = controller.answeredUsageProviders.filter((p) =>
    besideApimes(p.provider)
  )
  const expectedUsageProviders = controller.expectedUsageProviders.filter(besideApimes)
  // A picked machine or an open menu keeps the button, or there would be no way back.
  const inUse = controller.usageMenuOpen || controller.usageMachine.pickedHostId !== null
  if (answeredUsageProviders.length + expectedUsageProviders.length === 0 && !inUse) {
    return null
  }
  return {
    ...controller,
    answeredUsageProviders,
    expectedUsageProviders,
    pendingUsageProviders: controller.pendingUsageProviders.filter(besideApimes),
    rosterProviders: controller.rosterProviders.filter((p) => besideApimes(p.provider)),
    isEmptyUsageState: false,
    showEmptyUsageCta: false,
    usageSurface: 'menu'
  }
}
