// Mes fork layer (docs/mes/FORK.md): APIMes Studio runs every agent on the user's APIMes Token Plan,
// so the status bar shows each of its plans (ApimesStatusBarPlans.tsx) in place of upstream's
// per-provider usage chips.
import React, { useCallback, useEffect, useState } from 'react'
import { BarChart3 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { ApimesPlanSegments, apimesPlanSegments } from './ApimesStatusBarPlans'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { apimesWindowLabel } from '@/components/provider-accounts/apimes-usage-window-label'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import {
  APIMES_USAGE_POLL_MS,
  type ApimesStatus,
  type ApimesUsage
} from '../../../../../shared/mes/apimes/apimes-agent-routing'

// Status is a local settings read; usage is a request to APIMes, so it refreshes less often.
const STATUS_POLL_MS = 15_000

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
          forceUsage || status.keyHint !== keyHint || Date.now() - usageAt >= APIMES_USAGE_POLL_MS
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
      : 'APIMes'
  // Each plan as upstream shows each provider; the label stands in while signed out or loading.
  const plans = status.connected && usage?.valid ? apimesPlanSegments(usage) : []
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={open}
          aria-label={label}
          className="inline-flex h-5 min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
        >
          {plans.length > 0 ? (
            <ApimesPlanSegments plans={plans} display={display} />
          ) : (
            <>
              <BarChart3 className="size-3.5" />
              <span className="tabular-nums">{label}</span>
            </>
          )}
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
                  <div>{seat.name}</div>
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
