import type { FleetNode } from './fleet-config.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, vi } from 'vitest'
import { ReportJournal } from '../accounts/report-journal.js'
import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import { reconcileCellAdmissionAtStartup } from '../cell/admission/cell-admission-startup.js'
import { loadRelayConfig } from '../config.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import { openInMemoryRelayDatabase, type RelayDatabase } from '../database/database.js'
import { createForwarding } from './forwarding.js'

const US = 'https://us.example.test'
export const HK = 'https://hk.example.test'
export const KEY = 'forwarder-key-forwarder-key-forwarder-key'

let hosts = 0
export const computer = (userId: string) => ({
  userId,
  relayHostId: `host${String(++hosts).padStart(12, '0')}`
})

export async function scheduler(
  database?: RelayDatabase,
  dir = mkdtempSync(join(tmpdir(), 'relay-route-')),
  journal?: ReportJournal,
  previous?: { key: string; until: number },
  nodes?: FleetNode[]
) {
  const db = database ?? (await openInMemoryRelayDatabase())
  const config = loadRelayConfig({
    APIMES_STUDIO_RELAY_PUBLIC_URL: US,
    APIMES_STUDIO_RELAY_CELL_URL: US,
    APIMES_STUDIO_RELAY_AUTH_ISSUER: 'https://issuer.test',
    APIMES_STUDIO_RELAY_JWKS_URL: 'https://issuer.test/jwks',
    APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: 'k'.repeat(48),
    APIMES_STUDIO_RELAY_ADMIN_AUDIENCE: `${US}/v1/admin/drain`,
    APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT: 'deploy@example.test',
    APIMES_STUDIO_RELAY_DATA_DIR: dir,
    APIMES_STUDIO_RELAY_REPORT_URL: 'https://site.test/report',
    APIMES_STUDIO_RELAY_REPORT_SECRET: 'site-secret-site-secret-site-secret'
  })
  await reconcileCellAdmissionAtStartup(config, new RelayAssignmentStore(db))
  const forwarding = createForwarding(
    config,
    nodes?{side:'scheduler',nodes}:{ side: 'scheduler', url: HK, key: KEY, previous },
    db,
    undefined,
    {},
    journal
  )
  const connected = new Set<ReturnType<typeof computer>>()
  type Session = { identity: { sub: string }; relayHostId: string; state: 'active' }
  const registry = {
    reviewSessions(decide: (session: Session) => unknown) {
      const before = connected.size
      for (const host of connected) {
        if (decide({ identity: { sub: host.userId }, relayHostId: host.relayHostId, state: 'active' })) {
          connected.delete(host)
        }
      }
      return before - connected.size
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the route only calls reviewSessions.
  forwarding.start(registry as unknown as HostSessionRegistry)
  onTestFinished(async () => {
    forwarding.stop()
    rmSync(dir, { recursive: true, force: true })
    if (!database) {
      await db.close()
    }
  })
  const ask = async (path: string, body: object, key = KEY, current = false) => {
    const text = JSON.stringify(body)
    const response = await forwarding.handle(
      new Request(`${US}/v1/forwarder/${path}`, {
        method: 'POST',
        headers: { ...(current ? { 'x-relay-current': '1' } : {}), authorization: `Bearer ${key}`, 'content-length': String(text.length) },
        body: text
      })
    )
    return { status: response!.status, body: (await response!.json()) as Record<string, unknown> }
  }
  let trafficCounter = 1_000
  const heartbeat = async (controls: object[] = [], traffic = trafficCounter) => {
    trafficCounter = traffic
    return (await ask('heartbeat', { controls, trafficCounter })).body.result
  }
  let revision = 0
  const switchTo = (mode: string, accounts: string[] = [], limit_bytes = 1_000_000, more = {}) =>
    forwarding.route!.applySettings({ revision: ++revision, mode, accounts, limit_bytes, ...more })
  // What `/v1/assign` does when a computer asks where to connect.
  const connect = async (host: ReturnType<typeof computer>) => {
    const { cellUrl, assignmentEpoch } = await forwarding.assignments.assign(
      host,
      undefined,
      undefined,
      undefined,
      { hostRequested: true }
    )
    return { on: cellUrl === HK ? 'hk' : 'us', epoch: assignmentEpoch }
  }
  await vi.advanceTimersByTimeAsync(10)
  await heartbeat()
  return { forwarding, db, dir, ask, heartbeat, switchTo, connect, connected }
}

export function batchJournal(path = ':memory:') {
  const api = { url: 'https://site.test/report', secret: KEY, cell: 'us' }
  const journal = new ReportJournal(path, api, 'admin', { ...api, cell: 'hk' })
  if (path === ':memory:') { onTestFinished(() => journal.close()) }
  return journal
}

export function usageBatch(sequence: number, accounts: object[]) {
  return { version: 1, cell: 'hk', generation: 'first', sequence, payload: JSON.stringify({ cell: 'hk', accounts }) }
}
