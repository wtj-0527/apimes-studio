import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { collectBundle } from './bundle'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

// A fresh module is a fresh app process.
async function startApp(directory: string) {
  vi.resetModules()
  const link = await import('./desktop-link-history')
  const relay = await import('./relay-history')
  const { DesktopLinkLog } = await import('../apimes/desktop-remote/desktop-link-log')
  await link.openDesktopLinkHistory(join(directory, 'desktop-link-history.json'))
  await relay.openRelayHistory(join(directory, 'relay-history.json'))
  return { ...link, ...relay, DesktopLinkLog }
}
type App = Awaited<ReturnType<typeof startApp>>

function bundled(app: App, directory: string) {
  const { payload } = collectBundle({
    traceFilePath: join(directory, 'none.ndjson'),
    maxFiles: 1,
    appVersion: '1.0.0',
    platform: 'darwin',
    arch: 'arm64',
    osRelease: '1',
    orcaChannel: 'dev',
    relayHistoryRecord: app.relayHistoryRecord() ?? undefined,
    desktopLinkHistoryRecord: app.desktopLinkHistoryRecord() ?? undefined
  })
  const records = payload
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const entries = (type: string): Record<string, unknown>[] =>
    records.find((record) => record.type === type)?.entries ?? []
  return { payload, link: entries('desktop-link-history'), relay: entries('relay-history') }
}

it('still reports a drop hours and a restart later, and leaves the phone history alone', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'desktop-link-history-'))
  vi.setSystemTime('2026-01-02T03:00:00Z')
  const first = await startApp(directory)
  expect(first.desktopLinkHistoryRecord()).toBeNull()
  first.recordRelayHistory('control-closed', '1006')
  const log = new first.DesktopLinkLog('device')
  log.connected('direct')
  log.pathLost('heartbeat_timeout')
  await vi.advanceTimersByTimeAsync(3_000)
  log.connected('relay')
  log.connected('direct', 'preferred_route')
  // A flapping link folds, whichever side of a recovery it is on.
  for (let i = 0; i < 100; i++) {
    log.controlLost('socket_close', 1006)
    await vi.advanceTimersByTimeAsync(i === 50 ? 9_000 : 1_000)
    log.controlRestored('reconnected')
  }
  log.queueFull('stream')
  log.end('recovery_expired')
  log.end('dial_failed')
  await first.flushDesktopLinkHistory()
  await first.flushRelayHistory()

  vi.setSystemTime('2026-01-02T09:00:00Z')
  const second = await startApp(directory)
  const { link, relay } = bundled(second, directory)
  const side = 'device'
  expect(link).toMatchObject([
    { event: 'app-started' },
    { event: 'connected', side, route: 'direct', at: '2026-01-02T03:00:00.000Z' },
    { event: 'path-lost', side, route: 'direct', reason: 'heartbeat_timeout' },
    { event: 'path-restored', route: 'relay', previousRoute: 'direct', recoveryMs: 3000 },
    { event: 'route-changed', route: 'direct', previousRoute: 'relay', reason: 'preferred_route' },
    { event: 'control-lost', reason: 'socket_close', closeCode: 1006, count: 100 },
    { event: 'control-restored', recoveryMs: 9000, count: 100 },
    { event: 'queue-full', reason: 'stream' },
    { event: 'session-ended', reason: 'recovery_expired' },
    { event: 'app-started' }
  ])
  expect(link).toHaveLength(10)
  expect(relay.map(({ event }) => event)).toEqual(['app-started', 'control-closed', 'app-started'])
})

it('writes and reads back only listed codes and numbers', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'desktop-link-history-'))
  const file = join(directory, 'desktop-link-history.json')
  const first = await startApp(directory)
  first.recordDesktopLink('session-ended', { reason: 'connect ECONNREFUSED 10.1.2.3 alice-mac' })
  await first.flushDesktopLinkHistory()
  expect(readFileSync(file, 'utf8')).not.toMatch(/10\.1|alice/)

  const at = '2026-01-02T03:00:00.000Z'
  writeFileSync(
    file,
    JSON.stringify([
      { at, event: 'alice', reason: 'alice', route: 'alice', side: 'alice', name: 'alice' },
      { at, event: 'path-lost', reason: 'path_closed', closeCode: 'alice', recoveryMs: 'alice' }
    ])
  )
  const second = await startApp(directory)
  const { payload, link } = bundled(second, directory)
  expect(payload).not.toContain('alice')
  expect(link.slice(0, 2)).toEqual([
    { at, event: 'other', reason: 'other' },
    { at, event: 'path-lost', reason: 'path_closed' }
  ])
})

// A host waits all day for a computer that is off; those tries would hide a real drop.
it('does not report a host that nobody has connected to', async () => {
  const app = await startApp(mkdtempSync(join(tmpdir(), 'desktop-link-history-')))
  const host = new app.DesktopLinkLog('host')
  host.controlLost('ready_timeout')
  host.controlRestored('reconnected')
  host.end('peer_offline')
  expect(app.desktopLinkHistoryRecord()).toBeNull()
})

it('tells a refused ticket from a lost connection, without saying whose it was', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'desktop-link-history-'))
  const app = await startApp(directory)
  app.recordDesktopLink('network-changed')
  app.recordDesktopLink('proxy-changed')
  expect(app.desktopLinkHistoryRecord()).toBeNull()
  const log = new app.DesktopLinkLog('device')
  log.relay = () => ({ relayResume: true, renewal: false, pathSwitching: true })
  const miss = { reason: 'lan_timeout', lan: 'lan_timeout', tailscale: 'lan_unreachable' } as const
  log.lanMissed(miss)
  log.lanMissed(miss)
  log.connected('peer')
  const trace = { step: 'answer' as const, httpStatus: 503, systemProxy: true, direct: false }
  const withToken = { ...trace, token: 'alice' }
  log.ticketFailed('lease_failed', withToken, 120.4)
  log.ticketFailed('lease_timeout', { step: 'send', systemProxy: true, direct: true }, 4000)
  await vi.advanceTimersByTimeAsync(2000)
  log.controlRestored('renewed')
  log.controlLost('heartbeat_timeout', undefined, 16_000)
  log.controlRestored('reconnected')
  log.pathLost('network_changed', 2100)
  const { link, payload } = bundled(app, directory)
  const side = 'device'
  expect(link.slice(3)).toMatchObject([
    { event: 'lan-missed', side, ...miss },
    { event: 'connected', side, route: 'peer', pathSwitching: true },
    {
      ...trace,
      event: 'ticket-failed',
      side,
      route: 'peer',
      reason: 'lease_failed',
      requestMs: 120
    },
    {
      event: 'ticket-failed',
      side,
      route: 'peer',
      reason: 'lease_timeout',
      step: 'send',
      systemProxy: true,
      direct: true,
      requestMs: 4000
    },
    { event: 'ticket-restored', side, route: 'peer', reason: 'renewed', recoveryMs: 2000 },
    {
      event: 'control-lost',
      side,
      route: 'peer',
      reason: 'heartbeat_timeout',
      relayResume: true,
      renewal: false,
      silentMs: 16_000
    },
    { event: 'control-restored', side, route: 'peer', reason: 'reconnected', recoveryMs: 0 },
    { event: 'path-lost', side, route: 'peer', reason: 'network_changed', silentMs: 2100 }
  ])
  expect(payload).not.toContain('alice')
})
