// APIMes fork layer (docs/apimes/FORK.md): the status bar shows each APIMes Token Plan compactly: its
// logo, a mini bar and the used share of its tightest window, plus that window's reset countdown
// once it is nearly used up (王总 12-09 redesign). The labelled 5-hour / weekly rows live in the
// click-open panel (ApimesStatusBarUsage.tsx), not in the bar.
import React from 'react'
import { BarChart3 } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ClaudeIcon, OpenAIIcon } from '@/components/status-bar/accounts/provider-icons'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import { formatLocalizedResetDuration } from '@/components/status-bar/usage/usage-reset-caption'
import { formatBareUsagePercentage } from '@/components/status-bar/usage/usage-percentage-label'
import { cn } from '@/lib/class-names'
import {
  APIMES_USAGE_URGENT_PERCENT,
  apimesUsageBarClass
} from '@/components/provider-accounts/apimes-usage-bar-class'
import {
  clampUsedPercent,
  getDisplayedUsagePercentage,
  type UsagePercentageDisplay
} from '../../../../../shared/agent-usage/display/usage-percentage-display'
import type {
  ApimesPlatform,
  ApimesUsage,
  ApimesUsageWindow
} from '../../../../../shared/apimes/apimes/apimes-agent-routing'

export type ApimesPlanSegment = {
  key: string
  name: string
  platform: ApimesPlatform | null
  windows: ApimesUsageWindow[]
}

/** The 5-hour and weekly windows, as upstream's chip shows session and weekly; the Fable quota
 *  and other extras stay in the tooltip and Settings. */
function chipWindows(windows: readonly ApimesUsageWindow[]): ApimesUsageWindow[] {
  return windows.filter((entry) => entry.window === '5h' || entry.window === '7d')
}

/** One segment per plan; a single-plan key has no seats, only its own windows. */
export function apimesPlanSegments(usage: ApimesUsage): ApimesPlanSegment[] {
  const plans =
    usage.seats.length > 0
      ? usage.seats.map((seat) => ({
          key: seat.id,
          name: seat.name,
          platform: seat.platform,
          windows: chipWindows(seat.windows)
        }))
      : [{ key: 'key', name: 'APIMes', platform: null, windows: chipWindows(usage.windows) }]
  return plans.filter((plan) => plan.windows.length > 0)
}

const resetMs = (entry: ApimesUsageWindow): number | null =>
  entry.resetAt ? Date.parse(entry.resetAt) : null

function PlanLogo({ platform }: { platform: ApimesPlatform | null }): React.JSX.Element {
  if (platform === 'claude') {
    return <ClaudeIcon size={12} />
  }
  if (platform === 'codex') {
    return <OpenAIIcon size={12} />
  }
  return <BarChart3 className="size-3" />
}

/** The plan's tightest window: the one that limits it now. */
export function tightestWindow(plan: ApimesPlanSegment): ApimesUsageWindow {
  return plan.windows.reduce((tightest, entry) =>
    clampUsedPercent(entry.usedPercent) > clampUsedPercent(tightest.usedPercent) ? entry : tightest
  )
}

function PlanSegment({
  plan,
  display,
  now
}: {
  plan: ApimesPlanSegment
  display: UsagePercentageDisplay
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const tightest = tightestWindow(plan)
  const used = clampUsedPercent(tightest.usedPercent)
  const urgent = used >= APIMES_USAGE_URGENT_PERCENT
  // Only a nearly used-up plan says when it comes back; otherwise the countdown is noise.
  const reset = urgent ? formatLocalizedResetDuration(resetMs(tightest), now, locale) : null
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5"
      data-apimes-plan={plan.key}
      title={plan.name}
    >
      <span className="inline-flex text-muted-foreground" data-platform={plan.platform ?? ''}>
        <PlanLogo platform={plan.platform} />
      </span>
      {/* Colored like Settings' plan cards (王总 12-07), unlike upstream's grey chips. */}
      <span
        data-usage-bar
        className="block h-[6px] w-[36px] shrink-0 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={cn('block h-full rounded-full', apimesUsageBarClass(used))}
          style={{ width: `${getDisplayedUsagePercentage(used, display)}%` }}
        />
      </span>
      <span
        className={cn('tabular-nums', urgent ? 'font-medium text-destructive' : 'text-foreground')}
        data-apimes-plan-percent
      >
        {formatBareUsagePercentage(used, display, t)}
      </span>
      {reset ? (
        <span className="text-muted-foreground tabular-nums" data-apimes-plan-reset>
          {reset}
        </span>
      ) : null}
    </span>
  )
}

export function ApimesPlanSegments({
  plans,
  display
}: {
  plans: readonly ApimesPlanSegment[]
  display: UsagePercentageDisplay
}): React.JSX.Element {
  // Ticks every countdown live, like upstream's chips, not only on the usage poll.
  const now = useResetCountdownClock(plans.flatMap((plan) => plan.windows.map(resetMs)))
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5 overflow-hidden">
      {plans.map((plan) => (
        <PlanSegment key={plan.key} plan={plan} display={display} now={now} />
      ))}
    </span>
  )
}
