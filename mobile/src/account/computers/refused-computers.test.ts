import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RelayHostReachability } from '../../transport/relay/relay-host-reachability'
import { followRefusedComputers } from './refused-computers'

// Forgetting a computer ends its pairing, so only a lasting refusal may lead to it.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function follow() {
  const host: {
    state: ConnectionState
    relay: RelayHostReachability
    refusedAt: number | null
    rejected: boolean
    shown: boolean
    resumedAt: number | null
  } = {
    state: 'reconnecting',
    relay: 'connecting',
    refusedAt: null,
    rejected: false,
    shown: false,
    resumedAt: null
  }
  let changed = () => {}
  const forgotten: string[] = []
  const following = followRefusedComputers({
    connections: {
      getAllClients: () => [{ hostId: 'studio' }],
      subscribeAllHosts: (listener) => {
        changed = listener
        return () => {}
      },
      getState: () => host.state,
      isPairingRejected: () => host.rejected,
      getRelayHostReachability: () => host.relay,
      getRelayRefusedAt: () => host.refusedAt
    },
    forget: async (hostId, isRefused) => void (isRefused() && forgotten.push(hostId)),
    isInUse: () => host.shown,
    resumedAt: () => host.resumedAt
  })
  const set = (next: Partial<typeof host>) => {
    Object.assign(host, next)
    changed()
  }
  const refuse = () => set({ relay: 'credential-refused', refusedAt: Date.now() })
  return { set, refuse, forgotten, ...following }
}

it.each([
  'host-offline',
  'signed-out',
  'unreachable',
  'plan-required',
  'app-check-offline'
] as const)('keeps a computer that is only out of reach: %s', (relay) => {
  const { set, forgotten } = follow()
  set({ relay })
  vi.advanceTimersByTime(24 * 60 * 60_000)
  expect(forgotten).toEqual([])
})

it('forgets a computer only once Relay refuses it again after 90 s', () => {
  const { set, refuse, forgotten } = follow()
  refuse()
  vi.advanceTimersByTime(60_000)
  set({ relay: 'connecting' })
  refuse()
  vi.advanceTimersByTime(60_000)
  refuse()
  // From here on only network errors: the old refusals prove nothing more.
  vi.advanceTimersByTime(60 * 60_000)
  expect(forgotten).toEqual([])
  set({ resumedAt: Date.now() })
  vi.advanceTimersByTime(60_000)
  refuse()
  expect(forgotten).toEqual([])
  vi.advanceTimersByTime(60_000)
  refuse()
  expect(forgotten).toEqual(['studio'])
})

it('keeps the pairing on a refusal that the computer did not confirm', () => {
  const { set, forgotten } = follow()
  set({ state: 'auth-failed' })
  vi.advanceTimersByTime(24 * 60 * 60_000)
  expect(forgotten).toEqual([])
})

it('forgets one that refused the phone itself at once, but not while its page is open', () => {
  const { set, forgotten, check } = follow()
  set({ rejected: true, shown: true })
  vi.advanceTimersByTime(60 * 60_000)
  expect(forgotten).toEqual([])
  set({ shown: false })
  check()
  expect(forgotten).toEqual(['studio'])
})
