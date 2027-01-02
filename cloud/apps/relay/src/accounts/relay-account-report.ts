import { exchange, type ReportJournal } from './report-journal.js'
import type { RelayAccountMeter, RelayAccountRefusal } from './relay-account-meter.js'
import type { RelayReportHealth } from './relay-report-health.js'

// Every minute the relay tells APIMes, per account, how many desktops and phones it has connected
// and the bytes forwarded since the last report. APIMes answers with the accounts to block and the
// paired-phone limit (module studioplan, POST /api/v1/studio-plan/relay/report, shared secret).
// The cell's network health for the same window rides along (relay-report-health.ts).

export const RELAY_ACCOUNT_REPORT_MS = 60_000
const MIN_REPORT_MS = 15_000
const MAX_REPORT_MS = 5 * 60_000
const REPORT_TIMEOUT_MS = 10_000

export type RelayAccountActivityRow = { userId: string; hosts: number; phones: number }

type ReportAnswer = {
  max_desktop_links_per_account?: unknown
  max_paired_phones_per_account?: unknown
  blocked?: unknown
  blocked_reasons?: unknown
  next_report_seconds?: unknown
  require_app_attestation?: unknown
  limit_exempt_hosts?: unknown
  relay_route?: unknown
  relay_usage_review?: unknown
  awaiting_settlement?: unknown
}

export type RelayAccountReportDeps = {
  journal?: ReportJournal
  desktop?: {
    take(): { bytes: Map<string, number>; counts: Map<string, number> }
    restore(bytes: Map<string, number>): void
  } | null
  cellId: string
  url: string
  secret: string
  meter: RelayAccountMeter
  activity: () => RelayAccountActivityRow[]
  /** The cell's network health since the last report; a failed report hands it back. */
  health?: { take: () => RelayReportHealth; restore: (health: RelayReportHealth) => void }
  /** Which relay carries whom, when this one has a forwarder: its state, and APIMes' settings. */
  route?: {
    status(): object
    applySettings(settings: unknown): void
    reviewed?(answer: unknown): void
  }
  /** Numbers the reports of a relay whose reports another one passes on. */
  batches?: { next(): object; confirmed(): void }
  closePhones: (userId: string, refusal: RelayAccountRefusal) => number
  fetch?: typeof fetch
  schedule?: (run: () => void, ms: number) => () => void
  log?: (line: string) => void
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function reasons(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') {
      out[k] = v
    }
  }
  return out
}

// One report; resolves to the delay before the next one.
export async function reportRelayAccounts(
  deps: RelayAccountReportDeps,
  signal = AbortSignal.timeout(REPORT_TIMEOUT_MS)
): Promise<number> {
  if(deps.journal?.sealed && deps.journal.remotePause){return RELAY_ACCOUNT_REPORT_MS}
  const rows = deps.activity()
  const bytes = deps.meter.takeBytes()
  const health = deps.health?.take()
  const accounts = new Map<
    string,
    { user_id: string; hosts: number; phones: number; bytes: number }
  >()
  for (const row of rows) {
    accounts.set(row.userId, {
      user_id: row.userId,
      hosts: row.hosts,
      phones: row.phones,
      bytes: 0
    })
  }
  for (const [userId, n] of bytes) {
    const row = accounts.get(userId) ?? { user_id: userId, hosts: 0, phones: 0, bytes: 0 }
    row.bytes += Math.round(n)
    accounts.set(userId, row)
  }
  const desktop = deps.desktop?.take()
  if (desktop) {
    for (const id of new Set([...desktop.counts.keys(), ...desktop.bytes.keys()])) {
      const base = accounts.get(id) ?? { user_id: id, hosts: 0, phones: 0, bytes: 0 }
      accounts.set(
        id,
        Object.assign(base, {
          desktops: desktop.counts.get(id) ?? 0,
          desktop_bytes: desktop.bytes.get(id) ?? 0
        })
      )
    }
  }
  // Keep the bytes for the next report; keep enforcing the last answer.
  const giveBack = () => {
    deps.meter.restoreBytes(bytes)
    if (desktop) {
      deps.desktop?.restore(desktop.bytes)
    }
    if (health) {
      deps.health?.restore(health)
    }
  }
  let answer: ReportAnswer
  const journal = deps.journal
  let saved = false
  let deliveryFailure: { error: unknown } | undefined
  try {
    if (journal) {
      journal.inFlight = true
      const cell = journal.api.cell
      const entries = [...accounts.values()].map((row) => ({
        desktops: 0,
        desktop_bytes: 0,
        ...row
      }))
      const total = entries.reduce((n, row) => n + row.bytes + row.desktop_bytes, 0)
      const empty = entries.every((row) => !row.hosts && !row.phones && !row.desktops)
      journal.confirmedEmpty = false
      const pause = journal.paused ? journal.pauseEpoch : undefined
      const current = journal.enqueue(JSON.stringify({ cell, accounts: entries, health }), total)
      saved = true
      let batchPolicy: ReportAnswer | undefined
      try {
        await journal.send(signal, current, deps.route ? (policy) => { batchPolicy = policy } : undefined)
      } catch (error) {
        deliveryFailure = { error }
      }
      const state = journal.status()
      const policySignal = deliveryFailure ? AbortSignal.timeout(REPORT_TIMEOUT_MS) : signal
      try {
        answer = await exchange(journal.api, policySignal, 'policy', {
          cell,
          accounts: entries.map(({ user_id }) => ({ user_id })),
          receipt: deps.batches && !deliveryFailure ? state.receipt : undefined,
          relay_route: deps.route?.status()
        })
        if (journal.paused && pause === journal.pauseEpoch) {
          journal.confirmedEmpty = empty && state.batches === 0 && answer.awaiting_settlement !== true
        }
      } catch (error) {
        if (!batchPolicy) {
          throw error
        }
        // Only the policy endpoint can confirm settlement for maintenance.
        answer = batchPolicy
        deliveryFailure ??= { error }
      }
    } else {
      const response = await (deps.fetch ?? fetch)(deps.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.secret}` },
        body: JSON.stringify({
          cell: deps.cellId,
          accounts: [...accounts.values()],
          health,
          relay_route: deps.route?.status(),
          batch: deps.batches?.next()
        }),
        signal
      })
      if (response.ok) {
        answer = (await response.json()) as ReportAnswer
        deps.batches?.confirmed()
      } else {
        // APIMes could not write the usage down, but still says whom to serve and where.
        const { policy } = (await response.json().catch(() => ({}))) as { policy?: ReportAnswer }
        if (!policy || typeof policy !== 'object') {
          throw new Error(`status ${response.status}`)
        }
        answer = policy
        deliveryFailure = { error: new Error(`status ${response.status}`) }
        giveBack()
      }
    }
  } catch (error) {
    if (saved) {
      throw error
    }
    giveBack()
    throw error
  } finally {
    if (journal) {
      journal.inFlight = false
    }
  }
  // APIMes without the switch (older releases) sends none: the last settings hold.
  if (answer.relay_route !== undefined && answer.relay_route !== null) {
    deps.route?.applySettings(answer.relay_route)
  }
  deps.route?.reviewed?.(answer.relay_usage_review)
  const blocked = strings(answer.blocked)
  deps.meter.apply({
    maxDesktopLinksPerAccount:
      typeof answer.max_desktop_links_per_account === 'number'
        ? answer.max_desktop_links_per_account
        : deps.meter.maxDesktopLinksPerAccount,
    maxPairedPhonesPerAccount:
      typeof answer.max_paired_phones_per_account === 'number'
        ? answer.max_paired_phones_per_account
        : deps.meter.maxPairedPhonesPerAccount,
    blocked,
    blockedReasons: reasons(answer.blocked_reasons),
    // APIMes without the switch (older releases) leaves it off.
    requireAppAttestation: answer.require_app_attestation === true,
    // APIMes without review pairing codes (older releases) sends none: no exempt host.
    limitExemptHosts: strings(answer.limit_exempt_hosts)
  })
  // Close the phones of every blocked account still connected (new blocks and late attaches).
  let closed = 0
  for (const row of rows) {
    const refusal = deps.meter.blockedReason(row.userId)
    if (refusal && row.phones > 0) {
      closed += deps.closePhones(row.userId, refusal)
    }
  }
  if (closed > 0) {
    deps.log?.(`[apimes-relay] account report closed ${closed} phone(s) of blocked accounts`)
  }
  if (deliveryFailure) {
    throw deliveryFailure.error
  }
  const seconds =
    typeof answer.next_report_seconds === 'number'
      ? answer.next_report_seconds * 1000
      : RELAY_ACCOUNT_REPORT_MS
  return Math.min(MAX_REPORT_MS, Math.max(MIN_REPORT_MS, seconds))
}

// Reports until stopped. Failures are logged once until a report succeeds again.
export function startRelayAccountReport(
  deps: RelayAccountReportDeps
): () => (deadline: number) => Promise<void> {
  const schedule =
    deps.schedule ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      timer.unref?.()
      return () => clearTimeout(timer)
    })
  const log = deps.log ?? ((line: string) => console.warn(line))
  let stopped = false
  let cancel: (() => void) | null = null
  let failing = false
  const controller = new AbortController()
  let inFlight: Promise<void> | undefined
  const tick = (): void => {
    if (deps.journal?.sealed) {
      cancel = schedule(tick, RELAY_ACCOUNT_REPORT_MS)
      return
    }
    if (stopped) {
      return
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REPORT_TIMEOUT_MS)])
    inFlight = reportRelayAccounts({ ...deps, log }, signal)
      .then((next) => {
        if (failing) {
          log('[apimes-relay] account report recovered')
        }
        failing = false
        if (!stopped) {
          cancel = schedule(tick, next)
        }
      })
      .catch((error: unknown) => {
        if (!stopped && !failing) {
          log(
            `[apimes-relay] account report failed: ${error instanceof Error ? error.message : String(error)}`
          )
        }
        failing = true
        if (!stopped) {
          cancel = schedule(tick, RELAY_ACCOUNT_REPORT_MS)
        }
      })
  }
  cancel = schedule(tick, deps.journal?.status().batches ? 0 : RELAY_ACCOUNT_REPORT_MS)
  return () => {
    stopped = true
    cancel?.()
    return async (deadline) => {
      const remaining = () => Math.max(0, deadline - Date.now())
      const abort = setTimeout(() => controller.abort(), remaining() / 3)
      await inFlight
      clearTimeout(abort)
      for (let attempts = 2; attempts > 0 && remaining() > 0; attempts--) {
        const timeout = Math.ceil(remaining() / attempts)
        try {
          await reportRelayAccounts(deps, AbortSignal.timeout(timeout))
          return
        } catch {
          // The failed attempt restored both meters. The next batch carries the same bytes.
        }
      }
      let total = 0
      for (const bytes of deps.meter.takeBytes().values()) {
        total += Math.round(bytes)
      }
      for (const bytes of deps.desktop?.take().bytes.values() ?? []) {
        total += bytes
      }
      log(`[apimes-relay] unconfirmed usage: ${total} bytes`)
    }
  }
}
