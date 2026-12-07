// Mes fork layer (docs/mes/FORK.md): the status bar shows each APIMes Token Plan the way upstream
// shows each provider (StatusBarProviderSegment): its logo, a mini bar for its tightest window,
// then "42% 2h 48m · 59% 4d 6h" for its 5-hour and weekly windows.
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
} from '../../../../../shared/mes/apimes/apimes-agent-routing'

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
  const tightest = Math.max(...plan.windows.map((entry) => clampUsedPercent(entry.usedPercent)))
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
        className="block h-[6px] w-[48px] shrink-0 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={cn('block h-full rounded-full', apimesUsageBarClass(tightest))}
          style={{ width: `${getDisplayedUsagePercentage(tightest, display)}%` }}
        />
      </span>
      <span className="tabular-nums">
        {plan.windows.map((entry, index) => {
          const reset = formatLocalizedResetDuration(resetMs(entry), now, locale)
          return (
            <React.Fragment key={entry.window}>
              {index > 0 ? <span className="text-muted-foreground"> · </span> : null}
              <span
                className={
                  entry.usedPercent >= APIMES_USAGE_URGENT_PERCENT
                    ? 'font-medium text-destructive'
                    : 'text-foreground'
                }
              >
                {formatBareUsagePercentage(clampUsedPercent(entry.usedPercent), display, t)}
              </span>
              {reset ? <span className="text-muted-foreground">{` ${reset}`}</span> : null}
            </React.Fragment>
          )
        })}
      </span>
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
    <span className="inline-flex min-w-0 items-center gap-3 overflow-hidden">
      {plans.map((plan) => (
        <PlanSegment key={plan.key} plan={plan} display={display} now={now} />
      ))}
    </span>
  )
}
