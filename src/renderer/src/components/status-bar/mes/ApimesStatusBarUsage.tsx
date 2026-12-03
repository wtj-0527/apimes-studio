// Mes fork layer (docs/mes/FORK.md): APIMes Studio runs every agent on the user's APIMes Token Plan,
// so the status bar shows that plan's usage instead of upstream's per-provider usage chips.
import React, { useCallback, useEffect, useState } from 'react'
import { BarChart3 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { apimesWindowLabel } from '@/components/provider-accounts/apimes-usage-window-label'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import type {
  ApimesStatus,
  ApimesUsage
} from '../../../../../shared/mes/apimes/apimes-agent-routing'

// Status is a local settings read; usage is a request to APIMes, so it refreshes less often.
const STATUS_POLL_MS = 15_000
const USAGE_POLL_MS = 5 * 60_000

type Snapshot = { status: ApimesStatus | null; usage: ApimesUsage | null }

function readSnapshot(withUsage: boolean, previous: ApimesUsage | null): Promise<Snapshot> {
  return window.api.mesApimes.getStatus().then((status) =>
    status.connected && withUsage
      ? window.api.mesApimes.getUsage().then(
          (usage) => ({ status, usage }),
          () => ({ status, usage: previous })
        )
      : { status, usage: status.connected ? previous : null }
  )
}

function useApimesUsageSnapshot(): Snapshot {
  const [snapshot, setSnapshot] = useState<Snapshot>({ status: null, usage: null })
  useEffect(() => {
    let cancelled = false
    let keyHint: string | null | undefined
    let usageAt = 0
    let usage: ApimesUsage | null = null
    const tick = (forceUsage: boolean): void => {
      void window.api.mesApimes.getStatus().then((status) => {
        // A new sign-in, another key or a stale reading fetches usage again.
        const due =
          forceUsage || status.keyHint !== keyHint || Date.now() - usageAt >= USAGE_POLL_MS
        keyHint = status.keyHint
        if (!due) {
          return
        }
        usageAt = Date.now()
        return readSnapshot(true, usage).then((next) => {
          usage = next.usage
          if (!cancelled) {
            setSnapshot(next)
          }
        })
      })
    }
    tick(true)
    // Paused while the window is hidden; a returning window refreshes usage at once.
    const stop = installWindowVisibilityInterval({
      run: () => tick(false),
      runOnVisible: () => tick(true),
      intervalMs: STATUS_POLL_MS,
      slowWhileUnfocused: true
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [])
  return snapshot
}

/** "5h 23% · 7d 41%": each Token Plan window, used or remaining as the user prefers. */
function windowsLabel(
  windows: ApimesUsage['windows'],
  remaining: boolean,
  numbers: Intl.NumberFormat
): string {
  return windows
    .map((entry) => {
      const percent = Math.round(remaining ? 100 - entry.usedPercent : entry.usedPercent)
      return `${entry.window} ${numbers.format(percent)}%`
    })
    .join(' · ')
}

/**
 * Several plans: their windows are separate quotas, so the tightest one alone reads as if
 * everything were used up. Count the plans and the used-up ones instead; the tooltip lists each.
 */
function plansLabel(
  seats: ApimesUsage['seats'],
  t: ReturnType<typeof useTranslate>,
  numbers: Intl.NumberFormat
): string {
  const usedUp = seats.filter((seat) =>
    seat.windows.some((w) => (w.window === '5h' || w.window === '7d') && w.usedPercent >= 100)
  ).length
  const plans = t('mes.apimes.statusBar.plans', '{{n}} plans', {
    n: numbers.format(seats.length)
  })
  return usedUp > 0
    ? `${plans} · ${t('mes.apimes.statusBar.usedUp', '{{n}} used up', { n: numbers.format(usedUp) })}`
    : plans
}

/** One line per window: "5 hours: 17% used · resets …". */
function WindowLines({
  windows,
  remaining
}: {
  windows: ApimesUsage['windows']
  remaining: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const numbers = new Intl.NumberFormat(locale)
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' })
  return (
    <>
      {windows.map((entry) => (
        <div key={entry.window} className="text-muted-foreground">
          {apimesWindowLabel(t, entry.window)}:{' '}
          {remaining
            ? t('mes.apimes.statusBar.left', '{{percent}}% left', {
                percent: numbers.format(Math.round(100 - entry.usedPercent))
              })
            : t('mes.apimes.used', '{{percent}}% used', {
                percent: numbers.format(Math.round(entry.usedPercent))
              })}
          {entry.resetAt
            ? ` · ${t('mes.apimes.resets', 'resets {{time}}', {
                time: time.format(new Date(entry.resetAt))
              })}`
            : ''}
        </div>
      ))}
    </>
  )
}

export function ApimesStatusBarUsage(): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const display = normalizeUsagePercentageDisplay(useAppStore((s) => s.usagePercentageDisplay))
  const { status, usage } = useApimesUsageSnapshot()
  const open = useCallback(() => openApimesSignInSettings(), [])
  if (!status) {
    return null
  }
  const numbers = new Intl.NumberFormat(locale)
  const remaining = display === 'remaining'
  const label = !status.connected
    ? t('mes.apimes.statusBar.signIn', 'Sign in to APIMes')
    : usage && !usage.valid
      ? t('mes.apimes.statusBar.inactive', 'APIMes key inactive')
      : usage && usage.seats.length > 1
        ? `APIMes ${plansLabel(usage.seats, t, numbers)}`
        : usage && usage.windows.length > 0
          ? `APIMes ${windowsLabel(usage.windows, remaining, numbers)}`
          : 'APIMes'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={open}
          aria-label={label}
          className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1.5 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
        >
          <BarChart3 className="size-3.5" />
          <span className="tabular-nums">{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="max-w-80">
        {!status.connected ? (
          t('mes.apimes.statusBar.signInHint', 'Sign in to see your Token Plan usage here.')
        ) : usage ? (
          <div className="space-y-1">
            <div className="font-medium">
              {usage.planName ?? t('mes.apimes.plan', 'Token Plan')}
            </div>
            {usage.seats.length > 0 ? (
              usage.seats.map((seat) => (
                <div key={seat.id}>
                  <div>
                    {seat.name}
                    {seat.orderNo ? (
                      <span className="ml-1 font-mono text-muted-foreground">{seat.orderNo}</span>
                    ) : null}
                  </div>
                  <WindowLines windows={seat.windows} remaining={remaining} />
                </div>
              ))
            ) : (
              <WindowLines windows={usage.windows} remaining={remaining} />
            )}
            {usage.today ? (
              <div>
                {t('mes.apimes.today', 'Today: {{requests}} requests, {{tokens}} tokens', {
                  requests: numbers.format(usage.today.requests),
                  tokens: numbers.format(usage.today.totalTokens)
                })}
              </div>
            ) : null}
          </div>
        ) : (
          t('mes.apimes.loading', 'Loading…')
        )}
      </TooltipContent>
    </Tooltip>
  )
}
