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
  refreshHostOrcaRestartImpact,
  restartHostOrcaUpdate,
  settleHostOrcaUpdate
} from './host-orca-update'

type FakeHost = {
  appVersion: string
  runtimeId: string
  status: {
    state: string
    version?: string
    failurePhase?: 'download' | 'install'
    message?: string
  }
  ssh: string[]
  card?: Record<string, unknown>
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
    const { appVersion, runtimeId, status } = host
    const support = { installMode: 'interactive', automatic: true, reason: 'available' }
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
