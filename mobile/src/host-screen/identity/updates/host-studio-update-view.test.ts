import { describe, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import {
  downloadHostOrcaUpdate,
  readHostOrcaUpdate,
  readHostOrcaUpdateState,
  refreshHostOrcaRestartImpact,
  restartHostOrcaUpdate
} from './host-orca-update'
import { checkHostStudioUpdate, readHostStudioUpdateCheck } from './host-studio-update-check'
import { hostStudioRestartConfirmReady, hostStudioUpdateView } from './host-studio-update-view'

const UPDATER_CAPABILITIES = ['updater.remote-control.v1', 'updater.mobile.v1']
const AUTOMATIC = { installMode: 'interactive', automatic: true, reason: 'available' }

// A desktop on 1.0.0 whose feed has 2.0.0, which it installs by restarting as a new runtime.
type FakeHost = {
  appVersion: string
  runtimeId: string
  status: Record<string, unknown>
  installs: number
  hold: { method: string; release: Promise<void>; reached: boolean } | null
}

function computer(hostId: string) {
  const host: FakeHost = {
    appVersion: '1.0.0',
    runtimeId: 'r1',
    status: { state: 'not-available' },
    installs: 0,
    hold: null
  }
  const answer = (method: string): unknown => {
    if (method === 'updater.check') {
      host.status = {
        state: 'available',
        version: '2.0.0',
        changelog: {
          release: { title: '2.0.0', description: 'Faster sessions', releaseNotesUrl: 'x' },
          releasesBehind: 1
        }
      }
    } else if (method === 'updater.download') {
      host.status = { state: 'downloaded', version: '2.0.0' }
    } else if (method === 'updater.install') {
      host.installs += 1
      Object.assign(host, { appVersion: '2.0.0', runtimeId: 'r2', status: { state: 'idle' } })
      return { accepted: true, fromVersion: '1.0.0', targetVersion: '2.0.0', runtimeId: 'r1' }
    } else if (method === 'updater.restartImpact') {
      return {
        chats: [{ sessionId: 's1', agent: null, worktreeId: null, title: 'Bot' }],
        terminalPtyIds: []
      }
    }
    return {
      appVersion: host.appVersion,
      runtimeId: host.runtimeId,
      support: AUTOMATIC,
      status: host.status
    }
  }
  const client = {
    sendRequest: async (method: string) => {
      const hold = host.hold
      if (hold?.method === method) {
        hold.reached = true
        await hold.release
      }
      return { id: method, ok: true, result: answer(method) }
    },
    getState: () => 'connected',
    notifyForeground: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store only sends requests and reads state.
  const rpc = client as unknown as RpcClient
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store only looks up, holds and releases clients.
  const connections = {
    getAllClients: () => [{ hostId, client: rpc }],
    acquire: () => {},
    release: () => {}
  } as unknown as RpcClientContextValue
  const view = (online = true) =>
    hostStudioUpdateView({
      capabilities: UPDATER_CAPABILITIES,
      support: AUTOMATIC,
      online,
      update: readHostOrcaUpdateState(hostId),
      check: readHostStudioUpdateCheck(hostId)
    })
  return { host, rpc, connections, view }
}

function hold(host: FakeHost, method: string) {
  let release = () => {}
  host.hold = { method, release: new Promise<void>((done) => (release = done)), reached: false }
  return { reached: () => host.hold?.reached === true, release }
}

describe('Edit computer APIMes Studio update', () => {
  it('walks check → available → download → confirm → restart → updated, installing only after the confirm', async () => {
    const { host, rpc, connections, view } = computer('studio-flow')
    await readHostOrcaUpdate(rpc, 'studio-flow')
    // An answer from before this visit's check doesn't claim "up to date".
    expect(view().kind).toBe('idle')

    const checkHeld = hold(host, 'updater.check')
    const checking = checkHostStudioUpdate(connections, 'studio-flow')
    await vi.waitFor(() => expect(checkHeld.reached()).toBe(true))
    expect(view().kind).toBe('checking')
    checkHeld.release()
    await checking
    expect(view()).toEqual({ kind: 'available', version: '2.0.0', notes: 'Faster sessions' })

    await downloadHostOrcaUpdate(connections, 'studio-flow', 'Mac')
    expect(view()).toEqual({ kind: 'downloaded', version: '2.0.0' })

    // Restart and install opens its confirm only once it can say what stops.
    const impactHeld = hold(host, 'updater.restartImpact')
    const refreshing = refreshHostOrcaRestartImpact(connections, 'studio-flow')
    const state = () => readHostOrcaUpdateState('studio-flow')
    expect(hostStudioRestartConfirmReady(view(), state().impact, state().busy)).toBe(false)
    impactHeld.release()
    await refreshing
    host.hold = null
    expect(hostStudioRestartConfirmReady(view(), state().impact, state().busy)).toBe(true)
    expect(host.installs).toBe(0)

    await restartHostOrcaUpdate(connections, 'studio-flow')
    expect(host.installs).toBe(1)
    // Back on the new runtime: offline no longer matters, the reached version shows.
    expect(view(false)).toEqual({ kind: 'updated', version: '2.0.0' })
  })

  it('a restart in flight reads as reconnecting even while the computer is offline', () => {
    const view = hostStudioUpdateView({
      capabilities: UPDATER_CAPABILITIES,
      support: AUTOMATIC,
      online: false,
      check: null,
      update: {
        snapshot: null,
        impact: null,
        busy: true,
        entry: {
          environmentId: 'h',
          name: 'Mac',
          phase: 'restarting',
          currentVersion: '1.0.0',
          targetVersion: '2.0.0',
          progress: null,
          runtimeId: 'r1',
          liveTabCount: 0,
          liveLeafCount: 0,
          support: null,
          error: null
        }
      }
    })
    expect(view).toEqual({ kind: 'restarting', version: '2.0.0' })
  })

  it.each([
    ['an older desktop without the updater capabilities', [], AUTOMATIC, 'host-too-old'],
    [
      'a desktop whose status has no update support',
      UPDATER_CAPABILITIES,
      undefined,
      'host-too-old'
    ],
    [
      'a development build',
      UPDATER_CAPABILITIES,
      { installMode: 'interactive', automatic: false, reason: 'unpackaged-build' },
      'unpackaged-build'
    ],
    [
      'a headless server its service manager updates',
      UPDATER_CAPABILITIES,
      {
        installMode: 'unsupported-headless-serve',
        automatic: false,
        reason: 'manual-service-update-required'
      },
      'manual'
    ],
    [
      'a desktop whose policy turns updates off',
      UPDATER_CAPABILITIES,
      { installMode: 'interactive', automatic: false, reason: 'updates-disabled-by-policy' },
      'policy'
    ],
    [
      'a reason from a newer desktop',
      UPDATER_CAPABILITIES,
      { installMode: 'interactive', automatic: false, reason: 'something-new' },
      'updater-unavailable'
    ]
  ])('%s explains itself instead of offering a check', (_name, capabilities, support, block) => {
    const view = hostStudioUpdateView({
      capabilities,
      support,
      online: true,
      update: { snapshot: null, entry: null, impact: null, busy: false },
      check: null
    })
    expect(view).toEqual({ kind: 'unsupported', block })
  })
})
