import { afterEach, expect, it, vi } from 'vitest'
import { MobileEndpointSupervisor } from './mobile-endpoint-supervisor'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import {
  FakeRelaySession,
  FakeSession,
  dependencies,
  host,
  relay
} from './mobile-endpoint-supervisor-test-fakes'

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))
vi.mock('../../host-credentials/pairing-keychain', () => ({}))

afterEach(() => vi.useRealTimers())

async function startLeasedRelay(holdRotation = false) {
  vi.useFakeTimers()
  const logical = createStableLogicalRpcClient(new FakeSession('disconnected'), 'relay')
  const sessions: FakeRelaySession[] = []
  const supervisor = new MobileEndpointSupervisor(
    logical,
    host.id,
    relay,
    dependencies({
      directUnavailable: true,
      openRelay() {
        const session = new FakeRelaySession(
          holdRotation && sessions.length === 1 ? 'handshaking' : 'connected',
          null,
          Date.now() + 90_000
        )
        sessions.push(session)
        return session
      }
    })
  )
  await supervisor.start()
  expect(logical.getActivePath()).toBe('relay')
  expect(sessions).toHaveLength(1)
  return { logical, sessions, supervisor }
}

it.each([{ paths: ['lan'] }, { paths: ['p2p'] }, { paths: ['p2p', 'lan'] }] as const)(
  'retires the old lease on $paths and renews again after real recovery',
  async ({ paths }) => {
    const { logical, sessions, supervisor } = await startLeasedRelay()
    try {
      const active = new FakeSession('connected')
      for (const path of paths) {
        await logical.migrateTo(path === paths.at(-1) ? active : new FakeSession('connected'), path)
      }
      await vi.advanceTimersByTimeAsync(95_000)
      expect(logical.getActivePath()).toBe(paths.at(-1))
      expect(sessions).toHaveLength(1)
      // With direct probing disabled, a timer here is a stale lease retry.
      expect.soft(vi.getTimerCount()).toBe(0)
      supervisor.setForeground(false)
      await vi.advanceTimersByTimeAsync(35_000)
      supervisor.setForeground(true)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(logical.getActivePath()).toBe(paths.at(-1))
      expect(sessions).toHaveLength(1)
      expect.soft(vi.getTimerCount()).toBe(0)
      active.publishState('disconnected')
      await vi.advanceTimersByTimeAsync(1)
      expect(logical.getActivePath()).toBe('relay')
      expect(sessions).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(sessions).toHaveLength(3)
      expect(logical.getState()).toBe('connected')
    } finally {
      supervisor.stop()
      logical.close()
    }
  }
)

it('withdraws an in-flight renewal when a peer authenticates', async () => {
  const { logical, sessions, supervisor } = await startLeasedRelay(true)
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sessions).toHaveLength(2)
    await logical.migrateTo(new FakeSession('connected'), 'p2p')
    await vi.advanceTimersByTimeAsync(0)
    expect(sessions[1]!.close).toHaveBeenCalled()
    sessions[1]!.publishState('connected')
    await vi.advanceTimersByTimeAsync(95_000)
    expect(logical.getActivePath()).toBe('p2p')
    expect(sessions).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    supervisor.stop()
    logical.close()
  }
})

it('drops a lease that became due in the background before a LAN cutover', async () => {
  const { logical, sessions, supervisor } = await startLeasedRelay()
  try {
    await vi.advanceTimersByTimeAsync(55_000)
    supervisor.setForeground(false)
    await vi.advanceTimersByTimeAsync(10_000)
    await logical.migrateTo(new FakeSession('connected'), 'lan')
    supervisor.setForeground(true)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(logical.getActivePath()).toBe('lan')
    expect(sessions).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    supervisor.stop()
    logical.close()
  }
})
