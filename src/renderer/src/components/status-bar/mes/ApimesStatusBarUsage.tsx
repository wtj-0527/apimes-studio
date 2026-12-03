// Mes fork layer (docs/mes/FORK.md): APIMes Studio runs every agent on the user's APIMes Token Plan,
// so the status bar shows that plan's usage instead of upstream's per-provider usage chips.
import React, { useCallback, useEffect, useState } from 'react'
import { BarChart3 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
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
      : usage && usage.windows.length > 0
        ? `APIMes ${windowsLabel(usage.windows, remaining, numbers)}`
        : 'APIMes'
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' })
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
      <TooltipContent side="top" sideOffset={6} className="max-w-72">
        {!status.connected ? (
          t('mes.apimes.statusBar.signInHint', 'Sign in to see your Token Plan usage here.')
        ) : usage ? (
          <div className="space-y-0.5">
            <div className="font-medium">
              {usage.planName ?? t('mes.apimes.plan', 'Token Plan')}
            </div>
            {usage.windows.map((entry) => (
              <div key={entry.window}>
                {entry.window}:{' '}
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
            {usage.seats.length > 1
              ? usage.seats.map((seat) => (
                  <div key={seat.name} className="text-muted-foreground">
                    {seat.name}: {windowsLabel(seat.windows, remaining, numbers)}
                  </div>
                ))
              : null}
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
