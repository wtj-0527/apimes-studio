import { createHash } from 'node:crypto'
import { relayMaintenance } from '../process-lifecycle/relay-maintenance.js'
import { describe, expect, it, vi } from 'vitest'
import { ReportJournal } from './report-journal.js'
import { ReportBatches } from '../forwarder/forwarder-settlement.js'
import { RelayAccountMeter } from './relay-account-meter.js'
import { RELAY_ACCOUNT_REPORT_MS, reportRelayAccounts, startRelayAccountReport, type RelayAccountActivityRow } from './relay-account-report.js'

type Sent = { url: string; auth: string; body: { cell: string; accounts: { user_id: string; hosts: number; phones: number; bytes: number }[] } }

function harness(answers: (Response | Promise<Response> | Error)[], rows: RelayAccountActivityRow[]) {
  const sent: Sent[] = []
  const closed: [string, string][] = []
  const meter = new RelayAccountMeter(5)
  const fetchStub: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    sent.push({ url: String(input), auth: headers.get('authorization') ?? '', body: JSON.parse(String(init?.body)) })
    const next = answers.shift() ?? Response.json({ blocked: [] })
    if (next instanceof Error) {
      throw next
    }
    return next
  }
  const deps = {
    cellId: 'ovh-1',
    url: 'http://127.0.0.1:8080/api/v1/studio-plan/relay/report',
    secret: 'shared-secret-0123456789',
    meter,
    activity: () => rows,
    closePhones: (userId: string, refusal: string) => {
      closed.push([userId, refusal])
      return rows.find((r) => r.userId === userId)?.phones ?? 0
    },
    fetch: fetchStub
  }
  return { deps, sent, closed, meter }
}

it('keeps the last valid desktop limit across missing and invalid report fields', async () => {
  const answers = [10, undefined, 0, 11, 1.5, '3', null, 1].map((value) =>
    Response.json({ max_desktop_links_per_account: value, blocked: [] })
  )
  const h = harness(answers, [])
  expect(h.meter.maxDesktopLinksPerAccount).toBe(2)
  for (const expected of [10, 10, 10, 10, 10, 10, 10, 1]) {
    await reportRelayAccounts(h.deps)
    expect(h.meter.maxDesktopLinksPerAccount).toBe(expected)
  }
})

describe('relay account meter', () => {
  it('refuses blocked accounts with their reason and keeps the paired-phone limit APIMes sent', () => {
    // Until APIMes answers, an account may pair 3 phones for the relay.
    expect(new RelayAccountMeter().maxPairedPhonesPerAccount).toBe(3)
    const meter = new RelayAccountMeter(2)
    expect(meter.admitPhone('7')).toBeNull()
    expect(meter.apply({ maxPairedPhonesPerAccount: 3, blocked: ['8', '9'], blockedReasons: { 9: 'relay_daily_limit' } })).toEqual(['8', '9'])
    expect(meter.maxPairedPhonesPerAccount).toBe(3)
    expect(meter.admitPhone('7')).toBeNull()
    expect(meter.admitPhone('8')).toBe('studio_plan_required')
    expect(meter.admitPhone('9')).toBe('relay_daily_limit')
    // Only accounts blocked anew are reported; an unblocked account is admitted again. An invalid limit is ignored.
    expect(meter.apply({ maxPairedPhonesPerAccount: 0, blocked: ['8'] })).toEqual([])
    expect(meter.maxPairedPhonesPerAccount).toBe(3)
    expect(meter.admitPhone('9')).toBeNull()
  })

  it('requires app tokens only while APIMes says so', () => {
    const meter = new RelayAccountMeter()
    expect(meter.requireAppAttestation).toBe(false)
    expect(meter.admitPhone('7', false)).toBeNull()
    meter.apply({ maxPairedPhonesPerAccount: 3, blocked: ['8'], requireAppAttestation: true })
    expect(meter.admitPhone('7', false)).toBe('app_attestation_required')
    expect(meter.admitPhone('7', true)).toBeNull()
    // The subscription refusal names the real cause first.
    expect(meter.admitPhone('8', false)).toBe('studio_plan_required')
    // An answer without the switch keeps it; an explicit false lifts it.
    meter.apply({ maxPairedPhonesPerAccount: 3, blocked: [] })
    expect(meter.admitPhone('7', false)).toBe('app_attestation_required')
    meter.apply({ maxPairedPhonesPerAccount: 3, blocked: [], requireAppAttestation: false })
    expect(meter.admitPhone('7', false)).toBeNull()
  })

  it('hands bytes to one report and takes them back when it fails', () => {
    const meter = new RelayAccountMeter()
    meter.addBytes('7', 100)
    meter.addBytes('7', 50)
    meter.addBytes('8', -5)
    const taken = meter.takeBytes()
    expect([...taken]).toEqual([['7', 150]])
    expect([...meter.takeBytes()]).toEqual([])
    meter.addBytes('7', 1)
    meter.restoreBytes(taken)
    expect([...meter.takeBytes()]).toEqual([['7', 151]])
  })
})

describe('relay account report', () => {
  it('reports desktops, phones and bytes, then closes the phones of blocked accounts', async () => {
    const rows = [
      { userId: '7', hosts: 1, phones: 2 },
      { userId: '42', hosts: 1, phones: 1 }
    ]
    const h = harness(
      [Response.json({ max_paired_phones_per_account: 4, blocked: ['42'], blocked_reasons: { 42: 'studio_plan_required' }, next_report_seconds: 60 })],
      rows
    )
    h.meter.addBytes('7', 1000)
    h.meter.addBytes('9', 20) // a phone that left before the report
    const next = await reportRelayAccounts(h.deps)
    expect(next).toBe(60_000)
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]?.auth).toBe('Bearer shared-secret-0123456789')
    expect(h.sent[0]?.body).toEqual({
      cell: 'ovh-1',
      accounts: [
        { user_id: '7', hosts: 1, phones: 2, bytes: 1000 },
        { user_id: '42', hosts: 1, phones: 1, bytes: 0 },
        { user_id: '9', hosts: 0, phones: 0, bytes: 20 }
      ]
    })
    expect(h.closed).toEqual([['42', 'studio_plan_required']])
    expect(h.meter.maxPairedPhonesPerAccount).toBe(4)
    expect(h.meter.admitPhone('42')).toBe('studio_plan_required')
    expect(h.meter.requireAppAttestation).toBe(false)
  })

  it('takes the app-token requirement from the answer', async () => {
    const h = harness([Response.json({ blocked: [], require_app_attestation: true }), Response.json({ blocked: [] })], [])
    await reportRelayAccounts(h.deps)
    expect(h.meter.admitPhone('7', false)).toBe('app_attestation_required')
    // APIMes releases without the switch turn it off.
    await reportRelayAccounts(h.deps)
    expect(h.meter.admitPhone('7', false)).toBeNull()
  })

  it('takes the hosts free of the paired-phone limit from the answer', async () => {
    const h = harness([Response.json({ blocked: [], limit_exempt_hosts: ['review-host', 7, ''] }), Response.json({ blocked: [] })], [])
    await reportRelayAccounts(h.deps)
    expect([...h.meter.limitExemptHosts]).toEqual(['review-host'])
    // APIMes releases without review pairing codes send none.
    await reportRelayAccounts(h.deps)
    expect([...h.meter.limitExemptHosts]).toEqual([])
  })

  it('keeps the bytes and the last answer when APIMes cannot be reached', async () => {
    const h = harness([new Error('connect ECONNREFUSED'), new Response('no', { status: 503 })], [{ userId: '7', hosts: 1, phones: 1 }])
    h.meter.apply({ maxPairedPhonesPerAccount: 5, blocked: ['8'] })
    h.meter.addBytes('7', 300)
    await expect(reportRelayAccounts(h.deps)).rejects.toThrow('ECONNREFUSED')
    await expect(reportRelayAccounts(h.deps)).rejects.toThrow('status 503')
    expect(h.meter.admitPhone('8')).toBe('studio_plan_required')
    await reportRelayAccounts(h.deps)
    expect(h.sent[2]?.body.accounts).toEqual([{ user_id: '7', hosts: 1, phones: 1, bytes: 300 }])
  })

  it('keeps the bytes, yet follows the route and the blocks, when APIMes could not write them down', async () => {
    const policy = { blocked: ['8'], relay_route: { revision: 4 } }
    const h = harness([Response.json({ policy }, { status: 503 }), Response.json({ blocked: [] })], [])
    const applied: unknown[] = []
    const deps = { ...h.deps, route: { status: () => ({}), applySettings: (next: unknown) => void applied.push(next) } }
    h.meter.addBytes('7', 300)
    await expect(reportRelayAccounts(deps)).rejects.toThrow('status 503')
    expect(applied).toEqual([{ revision: 4 }])
    expect(h.meter.admitPhone('8')).toBe('studio_plan_required')
    await reportRelayAccounts(deps)
    expect(h.sent[1]?.body.accounts).toEqual([{ user_id: '7', hosts: 0, phones: 0, bytes: 300 }])
  })

  it('clamps the server interval and keeps reporting after a failure, logging once', async () => {
    const timers: { run: () => void; ms: number }[] = []
    const lines: string[] = []
    const h = harness([new Error('down'), new Error('down'), Response.json({ blocked: [], next_report_seconds: 1 })], [])
    const stop = startRelayAccountReport({
      ...h.deps,
      schedule: (run, ms) => {
        timers.push({ run, ms })
        return () => {}
      },
      log: (line) => lines.push(line)
    })
    const fire = async () => {
      timers.at(-1)!.run()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(timers[0]?.ms).toBe(RELAY_ACCOUNT_REPORT_MS)
    await fire()
    await fire()
    expect(lines).toEqual(['[apimes-relay] account report failed: down'])
    expect(timers.at(-1)!.ms).toBe(RELAY_ACCOUNT_REPORT_MS)
    await fire()
    expect(lines.at(-1)).toBe('[apimes-relay] account report recovered')
    expect(timers.at(-1)!.ms).toBe(15_000)
    stop()
  })
})

it('waits for the periodic batch and retries only the remaining phone and desktop traffic', async () => {
  const pending = Promise.withResolvers<Response>()
  const h = harness([pending.promise, new Error('lost reply')], [])
  let tick = () => {}
  let traffic = new Map<string, number>()
  const stop = startRelayAccountReport({
    ...h.deps,
    batches: new ReportBatches('run'),
    schedule(run) {
      tick = run
      return () => {}
    },
    desktop: {
      take() {
        const bytes = traffic
        traffic = new Map()
        return { bytes, counts: new Map() }
      },
      restore(bytes) {
        traffic = bytes
      }
    }
  })
  h.meter.addBytes('7', 50)
  tick()
  const flush = stop()
  h.meter.addBytes('7', 20)
  traffic.set('7', 30)
  const done = flush(Date.now() + 5000)
  await Promise.resolve()
  expect(h.sent).toHaveLength(1)
  pending.resolve(Response.json({}))
  await done
  expect(h.sent.map(({ body }) => body)).toMatchObject([
    { batch: { number: 1, confirmed: 0 }, accounts: [{ bytes: 50 }] },
    { batch: { number: 2, confirmed: 1 }, accounts: [{ bytes: 20, desktop_bytes: 30 }] },
    { batch: { number: 3, confirmed: 1 }, accounts: [{ bytes: 20, desktop_bytes: 30 }] }
  ])
})

it('logs only the combined unconfirmed bytes after both attempts fail', async () => {
  const h = harness([new Error('private'), new Error('private')], [])
  const lines: string[] = []
  h.meter.addBytes('private', 12)
  const stop = startRelayAccountReport({
    ...h.deps,
    desktop: {
      take: () => ({ bytes: new Map([['private', 17]]), counts: new Map() }),
      restore: () => {}
    },
    log: (line) => lines.push(line)
  })
  await stop()(Date.now() + 5000)
  expect(h.sent).toHaveLength(2)
  expect(lines).toEqual(['[apimes-relay] unconfirmed usage: 29 bytes'])
})

it('still enforces account policy when a queued batch is refused', async () => {
  const { deps, meter } = harness([], [{ userId: '7', hosts: 1, phones: 0 }])
  const journal = new ReportJournal(':memory:', { url: deps.url, secret: deps.secret, cell: 'us' }, 'admin')
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/capabilities')) { return Response.json({ version: 1, cell: 'us' }) }
    if (url.endsWith('/policy')) { return Response.json({ blocked: ['7'] }) }
    return new Response(null, { status: 503 })
  })
  try {
    meter.addBytes('7', 107)
    await expect(reportRelayAccounts({ ...deps, journal })).rejects.toThrow('batch status 503')
    expect(journal.status().bytes).toBe(107)
    expect(meter.admitPhone('7')).toBe('studio_plan_required')
  } finally {
    journal.close()
    vi.unstubAllGlobals()
  }
})

it('keeps a prepared relay sealed against a concurrent or stale resume', () => {
  const { deps } = harness([], [])
  const journal = new ReportJournal(':memory:', { url: deps.url, secret: deps.secret, cell: 'us' }, 'admin')
  try {
    const { handle, maintenanceStatus } = relayMaintenance(
      journal,
      () => ({ totalConnections: 0, preAuthConnections: 0, controls: 0, splices: 0, pendingSplices: 0, queuedBytes: 0 }),
      () => ({ metered: 0, assigned: 0, desktopQueued: 0 })
    )
    const post = (command: string, admission = '') =>
      handle(new Request(`http://localhost/v1/admin/maintenance/${command}`, {
        method: 'POST',
        headers: { authorization: 'Bearer admin', 'x-relay-admission': admission }
      }))!
    post('pause')
    journal.confirmedEmpty = true
    expect(post('prepare').status).toBe(200)
    const admission = maintenanceStatus()!.admission
    expect(post('resume').status).toBe(409)
    expect(journal.sealed).toBe(true)
    expect(post('resume', admission).status).toBe(200)
    post('pause')
    journal.confirmedEmpty = true
    expect(post('prepare').status).toBe(200)
    expect(post('resume', admission).status).toBe(409)
    expect(journal.sealed).toBe(true)
  } finally {
    journal.close()
  }
})

it.each([200, 503])('applies policy from a %i batch without treating it as settlement', async (status) => {
  const { deps, meter } = harness([], [{ userId: '7', hosts: 1, phones: 0 }])
  const journal = new ReportJournal(':memory:', { url: deps.url, secret: deps.secret, cell: 'us' }, 'admin')
  let settings: unknown
  const route = { status: () => ({}), applySettings: (value: unknown) => { settings = value } }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/capabilities')) {
      return Response.json({ version: 1, cell: 'us' })
    }
    if (url.endsWith('/policy')) {
      return new Response(null, { status: 503 })
    }
    const { payload, ...key } = JSON.parse(String(init.body))
    const policy = { blocked: ['7'], relay_route: { disabled: true, revision: 17 } }
    const proof = { ...key, sha256: createHash('sha256').update(payload).digest('hex'), day: '2027-01-01' }
    return Response.json(status === 200 ? { ...proof, policy } : { policy }, { status })
  })
  try {
    meter.addBytes('7', 107)
    await expect(reportRelayAccounts({ ...deps, journal, route })).rejects.toThrow('status 503')
    expect(settings).toEqual({ disabled: true, revision: 17 })
    expect(meter.admitPhone('7')).toBe('studio_plan_required')
    expect(journal.confirmedEmpty).toBe(false)
    expect(journal.status().bytes).toBe(status === 200 ? 0 : 107)
    if (status === 200) {
      expect(journal.status().receipt).toHaveProperty('sequence', 1)
      expect(journal.status().receipt).not.toHaveProperty('policy')
    }
  } finally {
    journal.close()
    vi.unstubAllGlobals()
  }
})
