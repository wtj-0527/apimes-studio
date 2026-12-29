import { useAppStoreKey } from '@/store/use-app-store-keys'
// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio runs every agent on the user's APIMes Token Plan,
// so the status bar shows each of its plans (ApimesStatusBarPlans.tsx) in place of upstream's
// per-provider usage chips. A click opens the plans with labelled 5-hour / weekly rows, the same
// cards as Settings (ApimesUsagePlans), like upstream's provider details menu.
import { ApimesLoginReminder } from './ApimesLoginReminder'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { UsageRefreshButton } from '../usage/UsageRefreshButton'
import { BarChart3, Settings } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ApimesUsagePlans } from '@/components/settings/accounts/providers/ApimesUsagePlans'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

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
type Trigger = 'poll' | 'refresh' | 'changed'

function installUsagePolling(
  refreshRef: React.RefObject<(trigger: Trigger) => void>,
  setSnapshot: (snapshot: Snapshot) => void,
  setRefreshing: (refreshing: boolean) => void
): () => void {
  let cancelled = false
  let readingStatus = false
  let readingUsage = false
  let forced = false
  let previous: Snapshot = { status: null, usage: null }
  let usageAt = 0

  const tick = async (trigger: Trigger): Promise<void> => {
    if (cancelled) {
      return
    }
    if (readingUsage) {
      // A save can finish after the server took the current snapshot.
      if (trigger === 'changed') {
        forced = true
      }
      return
    }
    if (trigger !== 'poll') {
      forced = true
    }
    if (readingStatus) {
      return
    }
    readingStatus = true
    try {
      const status = await window.api.apimes.getStatus()
      if (cancelled) {
        return
      }
      const sameAccount =
        status.baseUrl === previous.status?.baseUrl &&
        status.keyHint === previous.status.keyHint &&
        status.connected === previous.status.connected
      if (!forced && sameAccount && Date.now() - usageAt < APIMES_USAGE_POLL_MS) {
        return
      }
      forced = false
      usageAt = Date.now()
      let usage: ApimesUsage | null = null
      if (status.connected) {
        readingUsage = true
        setRefreshing(true)
        usage = await window.api.apimes
          .getUsage()
          .catch(() => (sameAccount ? previous.usage : null))
      }
      if (!cancelled && !forced) {
        previous = { status, usage }
        setSnapshot(previous)
      }
    } catch {
      // Retry a failed status read on the next tick.
      forced = false
    } finally {
      readingStatus = false
      readingUsage = false
      if (!cancelled) {
        if (forced) {
          void tick('refresh')
        } else {
          setRefreshing(false)
        }
      }
    }
  }
  void tick('refresh')
  refreshRef.current = tick
  const stop = installWindowVisibilityInterval({
    run: () => void tick('poll'),
    runOnVisible: () => void tick('refresh'),
    intervalMs: STATUS_POLL_MS,
    slowWhileUnfocused: true
  })
  return () => {
    cancelled = true
    stop()
  }
}

function useApimesUsageSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ status: null, usage: null })
  const [isRefreshing, setRefreshing] = useState(false)
  const refreshRef = useRef<(trigger: Trigger) => void>(() => {})
  useEffect(() => installUsagePolling(refreshRef, setSnapshot, setRefreshing), [])
  // Signing the account out takes the key too; every account change reloads this status.
  const authStatus = useAppStoreKey('orcaProfileAuthStatus')
  useEffect(() => {
    refreshRef.current('poll')
  }, [authStatus])
  const refresh = useCallback(() => refreshRef.current('refresh'), [])
  const changed = useCallback(() => refreshRef.current('changed'), [])
  return { ...snapshot, refresh, changed, isRefreshing }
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
  onRefresh,
  isRefreshing = false,
  onSeatsChanged,
  onOpenSettings
}: {
  usage: ApimesUsage
  onRefresh?: () => void
  isRefreshing?: boolean
  onSeatsChanged?: () => void
  onOpenSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const numbers = new Intl.NumberFormat(locale)
  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="shrink-0 text-sm font-medium">
          {t('apimes.apimes.statusBar.usageTitle', 'APIMes usage')}
        </span>
        {usage.today ? (
          <span className="ml-auto truncate text-xs text-muted-foreground tabular-nums">
            {t('apimes.apimes.today', 'Today: {{requests}} requests, {{tokens}} tokens', {
              requests: numbers.format(usage.today.requests),
              tokens: numbers.format(usage.today.totalTokens)
            })}
          </span>
        ) : null}
        {onRefresh ? (
          <div className={usage.today ? 'shrink-0' : 'ml-auto shrink-0'}>
            <UsageRefreshButton
              providerName="APIMes"
              isRefreshing={isRefreshing}
              onRefresh={onRefresh}
            />
          </div>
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
  const display = normalizeUsagePercentageDisplay(useAppStoreKey('usagePercentageDisplay'))
  const { status, usage, refresh, changed, isRefreshing } = useApimesUsageSnapshot()
  const [open, setOpen] = useState(false)
  const openSettings = useCallback(() => {
    setOpen(false)
    openApimesSignInSettings()
  }, [])
  if (!status) {
    return null
  }
  const chipClass =
    'inline-flex h-5 min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground'
  if (!status.connected) {
    return <ApimesLoginReminder refresh={changed} chipClass={chipClass} />
  }
  const label =
    usage && !usage.valid ? t('apimes.apimes.statusBar.inactive', 'APIMes key inactive') : 'APIMes'
  const plans = usage?.valid ? apimesPlanSegments(usage) : []
  if (plans.length === 0 || !usage) {
    // Inactive or loading: the chip goes straight to APIMes in Settings.
    return (
      <button type="button" onClick={openSettings} aria-label={label} className={chipClass}>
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
          onRefresh={refresh}
          isRefreshing={isRefreshing}
          onSeatsChanged={changed}
          onOpenSettings={openSettings}
        />
      </PopoverContent>
    </Popover>
  )
}
