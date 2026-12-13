// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio runs every agent on the user's APIMes Token Plan,
// so the status bar shows each of its plans (ApimesStatusBarPlans.tsx) in place of upstream's
// per-provider usage chips. A click opens the plans with labelled 5-hour / weekly rows, the same
// cards as Settings (ApimesUsagePlans), like upstream's provider details menu.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { BarChart3, Settings } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ApimesUsagePlans } from '@/components/settings/accounts/providers/ApimesUsagePlans'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { ApimesPlanSegments, apimesPlanSegments } from './ApimesStatusBarPlans'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import {
  APIMES_USAGE_POLL_MS,
  type ApimesStatus,
  type ApimesUsage
} from '../../../../../shared/apimes/apimes/apimes-agent-routing'

// Status is a local settings read; usage is a request to APIMes, so it refreshes less often.
const STATUS_POLL_MS = 15_000

type Snapshot = { status: ApimesStatus | null; usage: ApimesUsage | null }
type LiveSnapshot = Snapshot & { refresh: () => void }

function readSnapshot(withUsage: boolean, previous: ApimesUsage | null): Promise<Snapshot> {
  return window.api.apimes.getStatus().then((status) =>
    status.connected && withUsage
      ? window.api.apimes.getUsage().then(
          (usage) => ({ status, usage }),
          () => ({ status, usage: previous })
        )
      : { status, usage: status.connected ? previous : null }
  )
}

function useApimesUsageSnapshot(): LiveSnapshot {
  const [snapshot, setSnapshot] = useState<Snapshot>({ status: null, usage: null })
  const refreshRef = useRef<() => void>(() => {})
  useEffect(() => {
    let cancelled = false
    let keyHint: string | null | undefined
    let usageAt = 0
    let usage: ApimesUsage | null = null
    const tick = (forceUsage: boolean): void => {
      void window.api.apimes.getStatus().then((status) => {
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
    refreshRef.current = () => tick(true)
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
  const refresh = useCallback(() => refreshRef.current(), [])
  return { ...snapshot, refresh }
}

function formatResetTime(locale: string, iso: string | null): string {
  if (!iso) {
    return ''
  }
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
}

/** The click-open panel: every plan with labelled 5-hour / weekly rows, as in Settings. */
export function ApimesUsagePanelBody({
  usage,
  onSeatsChanged,
  onOpenSettings
}: {
  usage: ApimesUsage
  onSeatsChanged?: () => void
  onOpenSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const numbers = new Intl.NumberFormat(locale)
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-sm font-medium">
          {t('apimes.apimes.statusBar.usageTitle', 'APIMes usage')}
        </span>
        {usage.today ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {t('apimes.apimes.today', 'Today: {{requests}} requests, {{tokens}} tokens', {
              requests: numbers.format(usage.today.requests),
              tokens: numbers.format(usage.today.totalTokens)
            })}
          </span>
        ) : null}
      </div>
      <div className="scrollbar-sleek max-h-[60vh] overflow-y-auto px-3 py-3">
        <ApimesUsagePlans
          usage={usage}
          numbers={numbers}
          formatReset={(iso) => formatResetTime(locale, iso)}
          onSeatsChanged={onSeatsChanged}
        />
      </div>
      <div className="border-t border-border px-1.5 py-1.5">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Settings className="size-3.5" />
          {t('apimes.apimes.statusBar.openSettings', 'APIMes settings')}
        </button>
      </div>
    </>
  )
}

export function ApimesStatusBarUsage(): React.JSX.Element | null {
  const t = useTranslate()
  const display = normalizeUsagePercentageDisplay(useAppStore((s) => s.usagePercentageDisplay))
  const { status, usage, refresh } = useApimesUsageSnapshot()
  const [open, setOpen] = useState(false)
  const openSettings = useCallback(() => {
    setOpen(false)
    openApimesSignInSettings()
  }, [])
  if (!status) {
    return null
  }
  const label = !status.connected
    ? t('apimes.apimes.statusBar.signIn', 'Sign in to APIMes')
    : usage && !usage.valid
      ? t('apimes.apimes.statusBar.inactive', 'APIMes key inactive')
      : 'APIMes'
  // Each plan as upstream shows each provider; the label stands in while signed out or loading.
  const plans = status.connected && usage?.valid ? apimesPlanSegments(usage) : []
  const chipClass =
    'inline-flex h-5 min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground'
  if (plans.length === 0 || !usage) {
    // Signed out, inactive or loading: the chip goes straight to APIMes in Settings.
    return (
      <button
        type="button"
        onClick={openSettings}
        aria-label={label}
        title={
          status.connected
            ? undefined
            : t('apimes.apimes.statusBar.signInHint', 'Sign in to see your Token Plan usage here.')
        }
        className={chipClass}
      >
        <BarChart3 className="size-3.5" />
        <span className="tabular-nums">{label}</span>
      </button>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('apimes.apimes.statusBar.usageTitle', 'APIMes usage')}
          className={chipClass}
          data-testid="apimes-status-bar-usage"
        >
          <ApimesPlanSegments plans={plans} display={display} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        tone="panel"
        className="w-[22rem]"
        data-testid="apimes-status-bar-usage-panel"
      >
        <ApimesUsagePanelBody
          usage={usage}
          onSeatsChanged={refresh}
          onOpenSettings={openSettings}
        />
      </PopoverContent>
    </Popover>
  )
}
