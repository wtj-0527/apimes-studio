// APIMes fork layer (docs/apimes/FORK.md): one block per Token Plan the APIMes key covers, laid out like
// the APIMes Token Plan page: the platform logo and card title, then per window a label chip, a
// progress bar, the used percentage and the time left until it resets.
import { useEffect, useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { ClaudeIcon, OpenAIIcon } from '@/components/status-bar/accounts/provider-icons'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Switch } from '@/components/ui/switch'
import { useApimesUnifiedSeatSwitch } from './use-apimes-unified-seat-switch'
import { apimesWindowLabel } from '@/components/provider-accounts/apimes-usage-window-label'
import {
  APIMES_USAGE_URGENT_PERCENT,
  apimesUsageBarClass
} from '@/components/provider-accounts/apimes-usage-bar-class'
import type {
  ApimesPlatform,
  ApimesUsage,
  ApimesUsageSeat,
  ApimesUsageWindow
} from '../../../../../../shared/apimes/apimes/apimes-agent-routing'

type Props = {
  usage: ApimesUsage
  numbers: Intl.NumberFormat
  formatReset: (iso: string | null) => string
  /** Injected for tests; the countdown is relative to it. */
  now?: number
  /** Re-reads usage after a plan's unified-key switch is saved. */
  onSeatsChanged?: () => void
}

const MINUTE_MS = 60_000

function PlatformLogo({ platform }: { platform: ApimesPlatform | null }): React.JSX.Element | null {
  if (!platform) {
    return null
  }
  return (
    <span
      data-platform={platform}
      className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
    >
      {platform === 'claude' ? <ClaudeIcon size={16} /> : <OpenAIIcon size={16} />}
    </span>
  )
}

/** Chip colors per window, as on the APIMes page (design tokens): 5h blue, 7d green, Fable neutral. */
function chipClass(window: string): string {
  if (window === '5h') {
    return 'bg-chart-1/20 text-chart-4'
  }
  if (window.includes('fable')) {
    return 'bg-secondary text-secondary-foreground'
  }
  return 'bg-status-success-background text-status-success'
}

/** "3d 5h" / "5h 12m" / "12m" until the reset; null when unknown or past. */
export function apimesResetCountdown(
  t: ReturnType<typeof useTranslate>,
  resetAt: string | null,
  now: number
): string | null {
  const at = resetAt ? Date.parse(resetAt) : Number.NaN
  if (!Number.isFinite(at) || at <= now) {
    return null
  }
  const minutes = Math.max(1, Math.ceil((at - now) / MINUTE_MS))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  if (days > 0) {
    return t('apimes.apimes.countdown.daysHours', '{{d}}d {{h}}h', { d: days, h: hours })
  }
  if (hours > 0) {
    return t('apimes.apimes.countdown.hoursMinutes', '{{h}}h {{m}}m', { h: hours, m: mins })
  }
  return t('apimes.apimes.countdown.minutes', '{{m}}m', { m: mins })
}

function WindowRow({
  window,
  numbers,
  formatReset,
  now
}: Omit<Props, 'usage' | 'now'> & { window: ApimesUsageWindow; now: number }): React.JSX.Element {
  const t = useTranslate()
  const percent = Math.round(window.usedPercent)
  const countdown = apimesResetCountdown(t, window.resetAt, now)
  return (
    <div
      className="grid grid-cols-[minmax(4.5rem,auto)_1fr_3rem_4.5rem] items-center gap-2 text-xs"
      data-window={window.window}
    >
      <span
        className={cn(
          'justify-self-start rounded px-1.5 py-0.5 font-medium',
          chipClass(window.window)
        )}
      >
        {apimesWindowLabel(t, window.window)}
      </span>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className={cn('h-full rounded-full', apimesUsageBarClass(window.usedPercent))}
          style={{ width: `${Math.min(100, Math.max(0, window.usedPercent))}%` }}
        />
      </div>
      <span
        className={cn(
          'text-right tabular-nums',
          window.usedPercent >= APIMES_USAGE_URGENT_PERCENT ? 'font-medium text-destructive' : ''
        )}
      >
        {numbers.format(percent)}%
      </span>
      <span
        className="truncate text-muted-foreground tabular-nums"
        title={
          window.resetAt
            ? t('apimes.apimes.resets', 'resets {{time}}', { time: formatReset(window.resetAt) })
            : undefined
        }
      >
        {countdown ?? ''}
      </span>
    </div>
  )
}

/** The countdowns' clock, advanced once a minute (the finest unit they show). */
function useMinuteClock(fixed: number | undefined): number {
  const [now, setNow] = useState(() => fixed ?? Date.now())
  useEffect(() => {
    if (fixed !== undefined) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => setNow(Date.now()),
      intervalMs: MINUTE_MS,
      slowWhileUnfocused: true
    })
  }, [fixed])
  return fixed ?? now
}

/** 「通用 Key」: whether the unified key (what this app signs in with) uses this plan. */
function UnifiedSeatToggle({
  seat,
  unified
}: {
  seat: ApimesUsageSeat
  unified: ReturnType<typeof useApimesUnifiedSeatSwitch>
}): React.JSX.Element | null {
  const t = useTranslate()
  const checked = unified.checked(seat)
  if (checked === null) {
    return null
  }
  const label = t('apimes.apimes.unifiedSeat.label', 'Unified key')
  return (
    <label
      className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
      title={t(
        'apimes.apimes.unifiedSeat.hint',
        'On: the unified key may use this plan. Off: it skips this plan; the plan keeps running.'
      )}
    >
      {label}
      <Switch
        checked={checked}
        size="compact"
        aria-label={`${label} · ${seat.name}`}
        pending={unified.pending(seat) ? 'saving' : undefined}
        disabled={unified.pending(seat)}
        onCheckedChange={(next) => unified.change(seat, next)}
        data-testid="apimes-unified-seat-switch"
      />
    </label>
  )
}

export function ApimesUsagePlans({
  usage,
  numbers,
  formatReset,
  now: fixedNow,
  onSeatsChanged
}: Props): React.JSX.Element {
  const t = useTranslate()
  const now = useMinuteClock(fixedNow)
  const unified = useApimesUnifiedSeatSwitch(onSeatsChanged)
  // A single-seat key reports its own windows; the unified key reports every seat.
  const plans =
    usage.seats.length > 0
      ? usage.seats
      : [
          {
            id: 'key',
            name: usage.planName ?? t('apimes.apimes.plan', 'Token Plan'),
            platform: null,
            windows: usage.windows,
            orderNo: null,
            unifiedEnabled: null
          }
        ]
  return (
    <div className="divide-y divide-border">
      {plans.map((plan) => (
        <div key={plan.id} className="space-y-2 py-3 first:pt-0 last:pb-0" data-plan={plan.id}>
          <div className="flex items-center gap-2">
            <PlatformLogo platform={plan.platform} />
            <div className="min-w-0 flex-1 truncate text-sm font-medium">{plan.name}</div>
            <UnifiedSeatToggle seat={plan} unified={unified} />
          </div>
          <div className="space-y-1.5">
            {plan.windows.map((window) => (
              <WindowRow
                key={window.window}
                window={window}
                numbers={numbers}
                formatReset={formatReset}
                now={now}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
