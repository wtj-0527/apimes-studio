import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RelayHostReachability } from '../../transport/relay/relay-host-reachability'
import { followRefusedComputers } from './refused-computers'

// Forgetting a computer ends its pairing, so only a lasting refusal may lead to it.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function follow() {
  const host: {
    relay: RelayHostReachability
    rejected: boolean
    shown: boolean
    resumedAt: number | null
  } = { relay: 'connecting', rejected: false, shown: false, resumedAt: null }
  let changed = () => {}
  const forgotten: string[] = []
  const following = followRefusedComputers({
    connections: {
      getAllClients: () => [{ hostId: 'studio' }],
      subscribeAllHosts: (listener) => {
        changed = listener
        return () => {}
      },
      getState: () => 'reconnecting',
      isPairingRejected: () => host.rejected,
      getRelayHostReachability: () => host.relay
    },
    forget: async (hostId, isRefused) => void (isRefused() && forgotten.push(hostId)),
    isInUse: () => host.shown,
    resumedAt: () => host.resumedAt
  })
  const set = (next: Partial<typeof host>) => {
    Object.assign(host, next)
    changed()
  }
  return { set, forgotten, ...following }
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

it('forgets a computer Relay keeps refusing, not one it refused for a moment', () => {
  const { set, forgotten } = follow()
  set({ relay: 'credential-refused' })
  vi.advanceTimersByTime(60_000)
  set({ relay: 'connecting' })
  set({ relay: 'credential-refused' })
  vi.advanceTimersByTime(60_000)
  set({ resumedAt: Date.now() })
  vi.advanceTimersByTime(60_000)
  expect(forgotten).toEqual([])
  vi.advanceTimersByTime(60_000)
  expect(forgotten).toEqual(['studio'])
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
