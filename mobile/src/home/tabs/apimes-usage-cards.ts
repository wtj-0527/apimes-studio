// APIMes fork layer: the paired desktop's APIMes Token Plan usage on the phone's Usage tab. In APIMes the
// agents run on APIMes (apimes-routing-settings), so their own account lists are usually empty;
// without this the tab says "No usage yet" while the Token Plan is being used.
import { useEffect, useState } from 'react'
import * as z from 'zod'
import { isApimesForkActive } from '../../../../src/shared/branding/apimes-fork-mode'
import type {
  ApimesUsage,
  ApimesUsageWindow
} from '../../../../src/shared/apimes/apimes/apimes-agent-routing'
import { APIMES_ACCOUNT_USAGE_METHOD } from '../../../../src/shared/apimes/apimes/apimes-host-account'
import type { ProviderRateLimits } from '../../accounts/accounts-snapshot'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HomeUsageCard } from './home-usage-cards'
import type { Translate } from '../../i18n/mobile-i18n'

const WINDOW_MINUTES: Record<string, number> = { '5h': 300, '1d': 1440, '7d': 10080, '30d': 43200 }

function rateWindow(entry: ApimesUsageWindow) {
  const at = entry.resetAt ? Date.parse(entry.resetAt) : Number.NaN
  return {
    usedPercent: entry.usedPercent,
    windowMinutes: WINDOW_MINUTES[entry.window] ?? 0,
    resetsAt: Number.isFinite(at) ? at : null,
    resetDescription: null
  }
}

/** APIMes windows as the phone's usage meters read them: 5h the session, 7d the week. */
export function apimesRateLimits(
  windows: readonly ApimesUsageWindow[],
  now: number
): ProviderRateLimits {
  const find = (test: (name: string) => boolean) => windows.find((entry) => test(entry.window))
  const session = find((name) => name === '5h')
  const weekly = find((name) => name === '7d')
  const fable = find((name) => name.includes('fable'))
  const rest = windows.filter((entry) => entry !== session && entry !== weekly && entry !== fable)
  return {
    provider: 'apimes',
    session: session ? rateWindow(session) : null,
    weekly: weekly ? rateWindow(weekly) : null,
    ...(fable ? { fableWeekly: rateWindow(fable) } : {}),
    ...(rest.length > 0
      ? { buckets: rest.map((entry) => ({ ...rateWindow(entry), name: entry.window })) }
      : {}),
    updatedAt: now,
    error: null,
    status: 'ok'
  }
}

/** One card per Token Plan seat; a single-seat key is one card named after its plan. */
export function apimesUsageCards(usage: ApimesUsage, now: number): HomeUsageCard[] {
  const base = {
    accountId: null,
    email: null,
    subtitle: null,
    managedProvider: false,
    active: false,
    fetching: false,
    updatedAt: now,
    metered: true
  }
  if (usage.seats.length > 0) {
    return usage.seats.map((seat) => ({
      ...base,
      key: `apimes:${seat.id}`,
      provider: seat.platform ?? 'claude',
      title: seat.name,
      limits: apimesRateLimits(seat.windows, now),
      // As on the desktop: no switch without an order number, or from an APIMes that doesn't report it.
      ...(seat.orderNo && seat.unifiedEnabled !== null
        ? { unifiedSeat: { orderNo: seat.orderNo, enabled: seat.unifiedEnabled } }
        : {})
    }))
  }
  return [
    {
      ...base,
      key: 'apimes',
      provider: 'claude',
      title: usage.planName ?? 'Token Plan',
      limits: apimesRateLimits(usage.windows, now)
    }
  ]
}

const windowSchema = z.object({
  window: z.string(),
  usedPercent: z.number(),
  resetAt: z.string().nullable()
})
const usageSchema = z.looseObject({
  planName: z.string().nullable(),
  valid: z.boolean(),
  windows: z.array(windowSchema),
  seats: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      platform: z.enum(['claude', 'codex']).nullable(),
      windows: z.array(windowSchema),
      orderNo: z.string().nullable(),
      unifiedEnabled: z.boolean().nullable()
    })
  ),
  today: z.object({ requests: z.number(), totalTokens: z.number() }).nullable()
})

/** The desktop's answer as ApimesUsage; null when signed out or malformed. */
export function parseApimesUsage(value: unknown): ApimesUsage | null {
  const parsed = usageSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** The desktop's usage, read again on each refresh; null while unknown or signed out. */
export function useHostApimesUsage(
  client: RpcClient | null,
  connected: boolean,
  refreshKey: number
): { usage: ApimesUsage | null; readAt: number } {
  const [state, setState] = useState<{ usage: ApimesUsage | null; readAt: number }>({
    usage: null,
    readAt: 0
  })
  useEffect(() => {
    if (!isApimesForkActive() || !client || !connected) {
      setState({ usage: null, readAt: 0 })
      return
    }
    let cancelled = false
    void client
      .sendRequest(APIMES_ACCOUNT_USAGE_METHOD)
      .then((res) => {
        if (cancelled || !res.ok) {
          return
        }
        setState({ usage: parseApimesUsage(res.result), readAt: Date.now() })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [client, connected, refreshKey])
  return state
}

/** The usage tab's empty state: APIMes asks for the APIMes sign-in on the computer. */
export function apimesUsageEmptyMessage(t: Translate): string {
  return isApimesForkActive()
    ? t(
        'apimes.usage.signInOnComputer',
        'Sign in to APIMes on your computer to see your Token Plan usage here.'
      )
    : t(
        'home.usage.addAccountsOnComputer',
        'Add accounts in APIMes on your computer, in Settings → Accounts.'
      )
}
