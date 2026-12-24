import { dismissHostUpdate, hostUpdateBanner } from './host-update-banner'
import { read, write } from './host-update-state'
import { withStudioSnapshot } from './host-orca-update-snapshot'
import { UpdaterCheckParams } from '../../../../../src/shared/rpc-contract/updater/updater-params'
import { sendStudioAction } from './studio-update-action'
import { updateHostStudio } from './host-studio-install'
import { describe, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import {
  downloadHostOrcaUpdate,
  readHostOrcaUpdate,
  readHostOrcaUpdateState,
  recheckHostOrcaUpdate,
  refreshHostOrcaRestartImpact,
  restartHostOrcaUpdate,
  settleHostOrcaUpdate,
  subscribeHostOrcaUpdate
} from './host-orca-update'
import { hostOrcaUpdateKey, readSnapshot } from './host-orca-update-transport'

type FakeHost = {
  appVersion: string
  runtimeId: string
  status: {
    state: string
    version?: string
    percent?: number
    failurePhase?: 'download' | 'install'
    message?: string
    delayedUpdate?: { version: string; releasedAt: string; availableAt: string; delayDays: number }
  }
  ssh: string[]
  card?: Record<string, unknown>
  support: { installMode: string; automatic: boolean; reason: string; manualOnly?: boolean }
  lastInstallParams?: unknown
  /** Keeps one method's reply back until released; `reached` once it was asked. */
  hold: { method: string; release: Promise<void>; reached: boolean } | null
}

// A computer whose updater offers 2.0.0 and restarts onto it.
function computer(hostId: string) {
  const host: FakeHost = {
    appVersion: '1.0.0',
    runtimeId: 'r1',
    status: { state: 'available', version: '2.0.0' },
    ssh: [],
    support: { installMode: 'interactive', automatic: true, reason: 'available' },
    hold: null
  }
  let connected = true
  let generation = 1
  const answer = (method: string): unknown => {
    if (method === 'updater.download') {
      host.status = { state: 'downloaded', version: '2.0.0' }
    } else if (method === 'updater.install') {
      connected = false
      Object.assign(host, {
        appVersion: '2.0.0',
        runtimeId: `r${++generation}`,
        status: { state: 'idle' }
      })
      return { accepted: true, fromVersion: '1.0.0', targetVersion: '2.0.0', runtimeId: 'r1' }
    } else if (method === 'updater.restartImpact') {
      const plainSshTerminals = host.ssh.map((targetId) => ({ targetId, label: targetId }))
      return { chats: [], terminalPtyIds: [], plainSshTerminals }
    }
    const { appVersion, runtimeId, support, status } = host
    return { appVersion, runtimeId, support, status, pinnedVersionSupported: true, card: host.card }
  }
  let disconnect = () => {}
  const client = {
    onStateChange: (listener: (state: string) => void) => {
      disconnect = () => listener('disconnected')
      return () => {
        disconnect = () => {}
      }
    },
    sendRequest: async (method: string, params?: unknown) => {
      if (method === 'updater.check' && host.card) {
        const { card } = UpdaterCheckParams.parse(params)
        if (
          card?.action === 'update' &&
          card.runtimeId === host.runtimeId &&
          card.revision === host.card.revision
        ) {
          host.card = {
            ...host.card,
            revision: 'db809e02-5e87-40aa-969b-db55a2485794',
            actions: ['cancel'],
            restartVersion: '2.0.0'
          }
          host.status = { state: 'downloading', version: '2.0.0' }
        }
      }
      if (method === 'updater.install') {
        host.lastInstallParams = params
      }
      if (!connected) {
        throw new Error('host_not_connected')
      }
      // The host answers as it stands when asked, however late the reply arrives.
      const result = answer(method)
      const hold = host.hold
      if (hold?.method === method) {
        hold.reached = true
        await hold.release
      }
      return { id: method, ok: true, result }
    },
    getState: () => (connected ? 'connected' : 'disconnected'),
    notifyForeground: () => {
      connected = true
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store only sends requests and reads state.
  const rpc = client as unknown as RpcClient
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store only looks up, holds and releases clients.
  const connections = {
    getAllClients: () => [{ hostId, client: rpc }],
    acquire: () => {},
    release: () => {}
  } as unknown as RpcClientContextValue
  return {
    host,
    rpc,
    connections,
    disconnect: () => disconnect(),
    goOffline: () => {
      connected = false
      disconnect()
    }
  }
}

function held(host: FakeHost, method: string) {
  let release = () => {}
  const hold = {
    method,
    release: new Promise<void>((resolve) => (release = resolve)),
    reached: false
  }
  host.hold = hold
  return { hold, release }
}

const sshShown = (hostId: string) => {
  const impact = readHostOrcaUpdateState(hostId).impact
  return impact?.state === 'ready' ? impact.impact.plainSshTerminals?.map((t) => t.targetId) : []
}

describe('Orca update store: the newest answer wins', () => {
  it.each([
    ['r1', '2.0.0', false],
    ['new', '1.0.0', false],
    ['new', '2.0.0', true]
  ] as const)(
    'retains the accepted target across page exit and disconnect, checking runtime %s and version %s',
    async (runtimeId, appVersion, updated) => {
      const first = computer('card-a')
      const second = computer('card-b')
      first.host.card = {
        revision: '517d061a-739e-4a50-a5d6-73d6584ec39f',
        mode: 'notify',
        delayDays: 0,
        actions: ['update'],
        dismissed: false,
        impact: { chats: 0, terminals: 0 }
      }
      await readHostOrcaUpdate(first.rpc, 'card-a')
      await readHostOrcaUpdate(second.rpc, 'card-b')
      const before = readHostOrcaUpdateState('card-a').snapshot
      if (!before?.card) {
        throw new Error('missing card')
      }
      expect(readHostOrcaUpdateState('card-b').snapshot?.card).toBeUndefined()
      await expect(
        sendStudioAction(second.connections, 'card-b', before, 'update')
      ).rejects.toThrow('update_changed')
      const { hold, release } = held(first.host, 'updater.check')
      const action = sendStudioAction(first.connections, 'card-a', before, 'update')
      await vi.waitFor(() => expect(hold.reached).toBe(true))
      settleHostOrcaUpdate('card-a')
      await readHostOrcaUpdate(first.rpc, 'card-a')
      expect(readHostOrcaUpdateState('card-a').snapshot?.card?.restartVersion).toBe('2.0.0')
      expect(readHostOrcaUpdateState('card-a').cardUpdated).toBe(false)
      await readHostOrcaUpdate(second.rpc, 'card-b')
      first.goOffline()
      expect(await readHostOrcaUpdate(first.rpc, 'card-a')).toBe(false)
      expect(readHostOrcaUpdateState('card-a').snapshot?.appVersion).toBe('1.0.0')
      first.rpc.notifyForeground('focus')
      Object.assign(first.host, {
        runtimeId,
        appVersion,
        status: { state: 'idle' },
        card: { ...first.host.card, restartVersion: undefined, actions: [] }
      })
      await readHostOrcaUpdate(first.rpc, 'card-a')
      release()
      await action
      expect(readHostOrcaUpdateState('card-a').cardUpdated).toBe(updated)
      expect(readHostOrcaUpdateState('card-b').cardUpdated).toBe(false)
      expect(readHostOrcaUpdateState('card-a').snapshot).toMatchObject({
        runtimeId,
        appVersion,
        status: { state: 'idle' }
      })
      expect(readHostOrcaUpdateState('card-b').snapshot?.appVersion).toBe('1.0.0')
    }
  )

  it('closing a finished sheet keeps a newer version a later read showed', async () => {
    const { host, rpc, connections } = computer('h-close')
    await readHostOrcaUpdate(rpc, 'h-close')
    await downloadHostOrcaUpdate(connections, 'h-close', 'Mac')
    await restartHostOrcaUpdate(connections, 'h-close')
    expect(host.lastInstallParams).toEqual({ expectedVersion: '2.0.0' })
    // Another client moves the computer on while the "Updated" sheet is still open.
    Object.assign(host, { appVersion: '3.0.0', runtimeId: 'r3', status: { state: 'idle' } })
    await readHostOrcaUpdate(rpc, 'h-close')
    settleHostOrcaUpdate('h-close')
    expect(readHostOrcaUpdateState('h-close').snapshot?.appVersion).toBe('3.0.0')
  })

  it("a late Restart recheck never replaces a newer sheet refresh's list", async () => {
    const { host, rpc, connections } = computer('h-impact')
    await readHostOrcaUpdate(rpc, 'h-impact')
    await downloadHostOrcaUpdate(connections, 'h-impact', 'Mac')
    host.ssh = ['a']
    const { hold, release } = held(host, 'updater.restartImpact')
    const restart = restartHostOrcaUpdate(connections, 'h-impact')
    await vi.waitFor(() => expect(hold.reached).toBe(true))
    host.hold = null
    host.ssh = ['a', 'b']
    await refreshHostOrcaRestartImpact(connections, 'h-impact')
    release()
    await restart
    expect(sshShown('h-impact')).toEqual(['a', 'b'])
  })

  it('preserves post-rollback failurePhase and version so mobile surfaces restart rollback errors', async () => {
    const { host, rpc } = computer('h-rollback')
    host.status = {
      state: 'error',
      message: 'Rolled back after failed candidate health check',
      failurePhase: 'install',
      version: '2.0.0'
    }
    await readHostOrcaUpdate(rpc, 'h-rollback')
    expect(readHostOrcaUpdateState('h-rollback').snapshot?.status).toEqual({
      state: 'error',
      message: 'Rolled back after failed candidate health check',
      failurePhase: 'install',
      version: '2.0.0'
    })
  })

  it('refuses stale Download, Retry, and Restart after restart and recovers via recheck', async () => {
    const { host, rpc, connections } = computer('h-stale')
    const calls: string[] = []
    const send = rpc.sendRequest
    rpc.sendRequest = async (method: string, params?: unknown) => {
      calls.push(method)
      return send(method, params)
    }
    const entryOf = (id: string) => readHostOrcaUpdateState(id).entry

    await readHostOrcaUpdate(rpc, 'h-stale')
    host.runtimeId = 'r2'
    calls.length = 0
    await downloadHostOrcaUpdate(connections, 'h-stale', 'Mac')
    expect(entryOf('h-stale')?.error).toBe('remote_update_runtime_changed')
    expect(calls).toEqual(['updater.getStatus'])

    calls.length = 0
    await downloadHostOrcaUpdate(connections, 'h-stale', 'Mac')
    expect(entryOf('h-stale')?.error).toBe('remote_update_runtime_changed')
    expect(calls).toEqual(['updater.getStatus'])

    // Check again on an idle restarted host settles to current without reusing r1.
    host.status = { state: 'idle' }
    await recheckHostOrcaUpdate(connections, 'h-stale', 'Mac')
    expect(entryOf('h-stale')).toMatchObject({ phase: 'current', runtimeId: 'r2' })

    const { host: h2, rpc: rpc2, connections: c2 } = computer('h-stale-restart')
    await readHostOrcaUpdate(rpc2, 'h-stale-restart')
    await downloadHostOrcaUpdate(c2, 'h-stale-restart', 'Mac')
    h2.runtimeId = 'r2'
    await restartHostOrcaUpdate(c2, 'h-stale-restart')
    expect(entryOf('h-stale-restart')?.error).toBe('remote_update_runtime_changed')
    expect(h2.lastInstallParams).toBeUndefined()

    // Check again when restarted host offers an update clears stale entry so Download can proceed.
    h2.status = { state: 'available', version: '2.0.0' }
    await recheckHostOrcaUpdate(c2, 'h-stale-restart', 'Mac')
    expect(entryOf('h-stale-restart')).toBeNull()
    expect(readHostOrcaUpdateState('h-stale-restart').snapshot?.runtimeId).toBe('r2')
  })

  it('avoids duplicate getStatus on relayed servers and handles recheck failures and mid-poll restarts', async () => {
    const { rpc, connections } = computer('h-relayed')
    const calls: string[] = []
    const send = rpc.sendRequest
    rpc.sendRequest = async (method: string, params?: unknown) => {
      calls.push(method)
      return send(method, params)
    }
    const key = hostOrcaUpdateKey('h-relayed', 'runtime:srv-1')
    await readHostOrcaUpdate(rpc, key)
    calls.length = 0
    await downloadHostOrcaUpdate(connections, key, 'Server')
    expect(calls.slice(0, 2)).toEqual(['updater.getStatus', 'updater.check'])

    // Pre-snapshot check rejection keeps needsRecheck so Check again stays available.
    const { host: h3, rpc: rpc3, connections: c3 } = computer('h-recheck-err')
    await readHostOrcaUpdate(rpc3, 'h-recheck-err')
    h3.runtimeId = 'r2'
    await downloadHostOrcaUpdate(c3, 'h-recheck-err', 'Mac')
    const baseSend = rpc3.sendRequest
    rpc3.sendRequest = async (method: string, params?: unknown) => {
      if (method === 'updater.check') {
        throw new Error('host_not_connected')
      }
      return baseSend(method, params)
    }
    await recheckHostOrcaUpdate(c3, 'h-recheck-err', 'Mac')
    expect(readHostOrcaUpdateState('h-recheck-err').entry).toMatchObject({
      phase: 'failed',
      error: 'host_not_connected',
      needsRecheck: true,
      targetVersion: '2.0.0'
    })

    // Mid-poll restart from r2 -> r3 preserves targetVersion and reports runtime_changed, not r3 idle/error.
    let polled = false
    rpc3.sendRequest = async (method: string, params?: unknown) => {
      if (method === 'updater.check') {
        h3.status = { state: 'checking' }
      } else if (method === 'updater.getStatus' && !polled) {
        polled = true
        h3.runtimeId = 'r3'
        h3.status = { state: 'idle' }
      }
      return baseSend(method, params)
    }
    await recheckHostOrcaUpdate(c3, 'h-recheck-err', 'Mac')
    expect(readHostOrcaUpdateState('h-recheck-err').entry).toMatchObject({
      phase: 'failed',
      error: 'remote_update_runtime_changed',
      needsRecheck: true,
      targetVersion: '2.0.0'
    })
  })

  it('publishes not-available transitions when delayedUpdate appears or clears', async () => {
    const { host, rpc } = computer('h-delayed')
    const delayedUpdate = {
      version: '2.0.0',
      releasedAt: '2026-12-10T00:00:00Z',
      availableAt: '2026-12-17T00:00:00Z',
      delayDays: 7
    }
    const plain = { state: 'not-available' }
    const published: unknown[] = []
    const stop = subscribeHostOrcaUpdate('h-delayed', () =>
      published.push(readHostOrcaUpdateState('h-delayed').snapshot?.status)
    )
    for (const status of [plain, { ...plain, delayedUpdate }, plain]) {
      host.status = status
      await readHostOrcaUpdate(rpc, 'h-delayed')
    }
    stop()
    expect(published).toEqual([plain, { ...plain, delayedUpdate }, plain])
  })

  it('keeps manualOnly so a server that can never update remotely is not called merely old', async () => {
    const { host, rpc } = computer('h-manual-only')
    host.support = { ...host.support, automatic: false, manualOnly: true }
    await readHostOrcaUpdate(rpc, 'h-manual-only')
    expect(readHostOrcaUpdateState('h-manual-only').snapshot?.support).toEqual(host.support)
  })
})

describe('Legacy Studio host without card support', () => {
  async function ready(id: string) {
    const device = computer(id)
    await readHostOrcaUpdate(device.rpc, id)
    await refreshHostOrcaRestartImpact(device.connections, id)
    const shown = readHostOrcaUpdateState(id)
    const run = (active = () => true) =>
      updateHostStudio(device.connections, id, 'Mac', shown, active)
    return { ...device, run }
  }

  it('pins the accepted update, reconnects and consumes the offer', async () => {
    const { run, host } = await ready('once')
    await Promise.all([run(), run()])
    expect(host.lastInstallParams).toEqual({ expectedVersion: '2.0.0' })
    expect(readHostOrcaUpdateState('once').entry?.phase).toBe('updated')
    await run()
    expect(readHostOrcaUpdateState('once').entry).toMatchObject({
      phase: 'updated',
      runtimeId: 'r2',
      currentVersion: '2.0.0'
    })
    expect(host.runtimeId).toBe('r2')
  })

  it('does not adopt a download that another client finished before the tap', async () => {
    const { run, host } = await ready('observer')
    host.status = { state: 'downloaded', version: '2.0.0' }
    await run()
    expect(host.runtimeId).toBe('r1')
    expect(readHostOrcaUpdateState('observer').snapshot?.status.state).toBe('downloaded')
  })

  it.each(['disconnect', 'leave', 'impact', 'version', 'automatic', 'installing', 'runtime'])(
    'cancels automatic restart after %s',
    async (reason) => {
      const { run, host, disconnect } = await ready(reason)
      const { hold, release } = held(host, 'updater.download')
      let active = true
      const pending = run(() => active)
      await vi.waitFor(() => expect(hold.reached).toBe(true))
      if (reason === 'disconnect') {
        disconnect()
      }
      if (reason === 'leave') {
        active = false
      }
      if (reason === 'impact') {
        host.ssh = ['new']
      }
      if (reason === 'version') {
        host.status.version = '3.0.0'
      }
      if (reason === 'runtime') {
        host.runtimeId = 'different'
      }
      if (reason === 'automatic') {
        Object.assign(host.status, { automaticDownload: true })
      }
      if (reason === 'installing') {
        Object.assign(host.status, { installing: true })
      }
      release()
      await pending
      expect(host.appVersion).toBe('1.0.0')
      expect(readHostOrcaUpdateState(reason).busy).toBe(false)
    }
  )
})

it('keeps one notice through progress and restart, ending it on failure or verification', async () => {
  const id = 'banner'
  const { host, rpc } = computer(id)
  const version = '2.0.0'
  const card = {
    revision: '517d061a-739e-4a50-a5d6-73d6584ec39f',
    mode: 'notify',
    delayDays: 0,
    actions: [],
    dismissed: false,
    impact: null
  }
  host.card = { ...card, restartVersion: version }
  const show = (offline = false) =>
    hostUpdateBanner(read(id), offline, (_, fallback, options) =>
      fallback.replace('{{version}}', String(options?.version))
    )
  const publish = async (status: FakeHost['status']) => {
    host.status = status
    const snapshot = await readSnapshot(rpc, 1000)
    write(id, (current) => withStudioSnapshot(current, snapshot))
    return show()
  }
  const download = { state: 'downloading', version }
  expect(await publish(download)).toEqual({ message: 'Updating to 2.0.0…' })
  const notice = read(id).updateNotice
  expect(await publish({ ...download, percent: 41.9 })).toEqual({
    message: 'Downloading 2.0.0',
    percent: 42
  })
  expect((await publish({ ...download, percent: 81 }))?.percent).toBe(81)
  expect(read(id).updateNotice).toBe(notice)
  host.card = card
  expect(await publish({ state: 'error', failurePhase: 'download' })).toEqual({
    failed: true,
    message: 'The download was interrupted.'
  })
  host.card = { ...card, restartVersion: version }
  await publish({ ...download, percent: 0 })
  dismissHostUpdate(id, read(id).updateNotice)
  expect(await publish({ ...download, percent: 77 })).toBeNull()
  expect(await publish({ state: 'downloaded', version })).toBeNull()
  host.card = card
  expect(await publish({ state: 'error', failurePhase: 'install' })).toBeNull()
  host.card = { ...card, restartVersion: version }
  expect(await publish({ state: 'downloaded', version })).toEqual({ message: 'Installing 2.0.0…' })
  expect(show(true)).toEqual({ message: 'Restarting the desktop app. Reconnecting automatically…' })
  host.runtimeId = 'r2'
  host.appVersion = version
  host.card = card
  expect(await publish({ state: 'idle' })).toBeNull()
})

it('keeps older cards read only and receives settings and team restrictions on a later snapshot', async () => {
  const { host, rpc, connections, goOffline } = computer('settings')
  host.card = {
    revision: '517d061a-739e-4a50-a5d6-73d6584ec39f',
    mode: 'notify',
    delayDays: 0,
    actions: [],
    dismissed: true,
    impact: { chats: 0, terminals: 0 }
  }
  const legacy = await readSnapshot(rpc, 1000)
  expect(legacy.card?.preferences).toBeUndefined()
  host.card = {
    ...host.card,
    mode: 'auto',
    delayDays: 7,
    preferences: { mode: 'minimum', delayLocked: true }
  }
  expect((await readSnapshot(rpc, 1000)).card).toMatchObject({
    mode: 'auto',
    delayDays: 7,
    preferences: { mode: 'minimum', delayLocked: true }
  })
  const current = await readSnapshot(rpc, 1000)
  write('settings', (state) => withStudioSnapshot(state, current))
  goOffline()
  await expect(
    sendStudioAction(connections, 'settings', current, { mode: 'notify' })
  ).rejects.toThrow()
  expect(read('settings')).toMatchObject({
    busy: false,
    snapshot: { card: { mode: 'auto', delayDays: 7 } }
  })
  const future = computer('future')
  future.host.card = { ...host.card, preferences: { mode: 'future' } }
  expect((await readSnapshot(future.rpc, 1000)).card?.preferences).toBeUndefined()
})

it('reads percent-only hosts and preserves optional download counters from newer hosts', async () => {
  const { host, rpc } = computer('download-fields')
  const legacy = { state: 'downloading', version: '2.0.0', percent: 40 }
  host.status = legacy
  expect((await readSnapshot(rpc, 1000)).status).toMatchObject(legacy)
  const current = {
    ...legacy,
    transferred: 400,
    total: 1000,
    bytesPerSecond: 20,
    futureField: true
  }
  host.status = current
  expect((await readSnapshot(rpc, 1000)).status).toMatchObject({
    percent: 40,
    transferred: 400,
    total: 1000,
    bytesPerSecond: 20
  })
})
