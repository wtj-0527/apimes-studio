import { describe, expect, it, vi } from 'vitest'

const storage = vi.hoisted(() => new Map<string, string>())
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => void storage.set(key, value))
  }
}))
// The full host store pulls in React Native; the follower only reads its settled-list cache.
vi.mock('./host-store', () => ({ peekHosts: () => undefined }))

import { directEndpointCandidates } from './host-direct-endpoint-refresh'
import { createHostDirectEndpointFollower } from '../transport/connection/host-direct-endpoint-follower'
import {
  createStableLogicalRpcClient,
  type StableLogicalRpcClient
} from '../transport/connection/stable-logical-rpc-client'
import { createFakeRpcClient } from '../mobile-web-shell/test-support/bridge-host-test-fakes'
import {
  adoptHostDirectEndpoint,
  markHostDirectEndpointListed
} from './host-direct-endpoint-persistence'
import { loadStoredHostProfiles, writeStoredHostProfiles } from './host-metadata-store'

const LAN = 'ws://192.168.1.5:6768'
const MOVED_LAN = 'ws://192.168.1.9:6768'
const TAILNET = 'ws://100.101.1.2:6768'

describe('following a desktop direct endpoint', () => {
  it('offers only same-kind replacements for an address the desktop no longer lists', () => {
    const host = { endpoint: LAN, directEndpointOrigin: 'host' as const }
    expect(directEndpointCandidates(host, [TAILNET, MOVED_LAN, MOVED_LAN])).toEqual([MOVED_LAN])
    // A VPN or second NIC listed first must not win over the address in the old subnet.
    expect(directEndpointCandidates(host, ['ws://10.8.0.5:6768', MOVED_LAN])).toEqual([
      MOVED_LAN,
      'ws://10.8.0.5:6768'
    ])
    // Still listed: keep it even though the desktop now prefers Tailscale.
    expect(directEndpointCandidates(host, [TAILNET, LAN])).toEqual([])
    // Tailscale gone for a moment must not move a tailnet row onto LAN.
    expect(
      directEndpointCandidates({ endpoint: TAILNET, directEndpointOrigin: 'host' }, [LAN])
    ).toEqual([])
    // Unknown origin may be a tunnel or a pre-upgrade custom address.
    expect(directEndpointCandidates({ endpoint: LAN }, [MOVED_LAN])).toEqual([])
  })

  it('on Relay, also offers the other path, LAN first', () => {
    const crossPaths = { crossPaths: true }
    const lanRow = { endpoint: LAN, directEndpointOrigin: 'host' as const }
    const tailnetRow = { endpoint: TAILNET, directEndpointOrigin: 'host' as const }
    const vpn = 'ws://10.8.0.5:6768'
    expect(
      directEndpointCandidates(tailnetRow, [TAILNET, vpn, LAN], {
        crossPaths: true,
        localNetwork: 'WIFI:192.168.1'
      })
    ).toEqual([LAN, vpn, TAILNET])
    expect(directEndpointCandidates(lanRow, [TAILNET, LAN], crossPaths)).toEqual([LAN, TAILNET])
    expect(directEndpointCandidates(tailnetRow, [TAILNET, LAN], crossPaths)).toEqual([LAN, TAILNET])
    expect(
      directEndpointCandidates(tailnetRow, [LAN, 'ws://100.101.1.3:6768'], crossPaths)
    ).toEqual([LAN, 'ws://100.101.1.3:6768'])
    expect(directEndpointCandidates(lanRow, [MOVED_LAN, TAILNET], crossPaths)).toEqual([
      MOVED_LAN,
      TAILNET
    ])
    // Edit Host and unseen rows stay where the user or pairing put them.
    expect(
      directEndpointCandidates(
        { endpoint: LAN, directEndpointOrigin: 'manual' },
        [TAILNET],
        crossPaths
      )
    ).toEqual([])
    expect(directEndpointCandidates({ endpoint: LAN }, [LAN, TAILNET], crossPaths)).toEqual([])
  })

  it('works through the listed addresses past dead ones, across capped reads', async () => {
    await writeStoredHostProfiles([
      {
        id: 'h1',
        name: 'Desk',
        endpoint: LAN,
        directEndpointOrigin: 'host',
        publicKeyB64: 'pk',
        lastConnected: 1
      }
    ])
    const dead = ['ws://192.168.1.6:6768', 'ws://192.168.1.7:6768', 'ws://192.168.1.8:6768']
    const host = createFakeRpcClient()
    const dialed: string[] = []
    let now = 1_000
    const follower = createHostDirectEndpointFollower({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the follower only reads state and sends requests.
      client: host as unknown as StableLogicalRpcClient,
      hostId: 'h1',
      saved: { endpoint: LAN, directEndpointOrigin: 'host' },
      openDirect: (endpoint) => {
        dialed.push(endpoint)
        const direct = createFakeRpcClient({
          getState: () => (endpoint === MOVED_LAN ? 'connected' : 'connecting')
        })
        if (endpoint !== MOVED_LAN) {
          queueMicrotask(() => direct.pushState('disconnected'))
        }
        return direct
      },
      isForeground: () => true,
      onRelay: () => false,
      now: () => now
    })
    const answer = async (read: number): Promise<void> => {
      await vi.waitFor(() => expect(host.requests).toHaveLength(read))
      host.requests[read - 1]!.resolve({
        id: String(read),
        ok: true,
        result: { v: 1, endpoints: [...dead, MOVED_LAN] }
      })
    }
    follower.onConnected()
    await answer(1)
    await vi.waitFor(() => expect(dialed).toEqual(dead))

    // Long after the misses aged out, the next read still starts with the address not tried yet.
    now += 10 * 60_000
    follower.refresh()
    await answer(2)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(MOVED_LAN))
    expect(dialed).toEqual([...dead, MOVED_LAN])
    follower.stop()
  })

  it('saves only over a desktop-owned endpoint, never one typed in Edit Host', async () => {
    await writeStoredHostProfiles([
      { id: 'h1', name: 'Desk', endpoint: LAN, publicKeyB64: 'pk', lastConnected: 1 }
    ])
    expect(await markHostDirectEndpointListed('h1', [TAILNET, LAN])).toEqual({
      endpoint: LAN,
      directEndpointOrigin: 'host'
    })
    expect(await adoptHostDirectEndpoint('h1', LAN, MOVED_LAN)).toEqual({
      endpoint: MOVED_LAN,
      directEndpointOrigin: 'host'
    })

    // Edit Host saved the very value the desktop moved it to: it is the user's from now on.
    await writeStoredHostProfiles([
      {
        id: 'h1',
        name: 'Desk',
        endpoint: MOVED_LAN,
        directEndpointOrigin: 'manual',
        publicKeyB64: 'pk',
        lastConnected: 1
      }
    ])
    await adoptHostDirectEndpoint('h1', MOVED_LAN, 'ws://192.168.1.20:6768')
    await markHostDirectEndpointListed('h1', [MOVED_LAN])
    expect(await loadStoredHostProfiles()).toEqual([
      expect.objectContaining({ endpoint: MOVED_LAN, directEndpointOrigin: 'manual' })
    ])
  })
})

describe('switching between LAN and Tailscale without re-pairing', () => {
  const savedRow = async (endpoint: string): Promise<void> => {
    await writeStoredHostProfiles([
      {
        id: 'h1',
        name: 'Desk',
        endpoint,
        directEndpointOrigin: 'host',
        publicKeyB64: 'pk',
        lastConnected: 1
      }
    ])
  }

  it('keeps LAN verification across a fast P2P win and drains downloads before switching', async () => {
    await savedRow(TAILNET)
    const relay = createFakeRpcClient()
    const peer = createFakeRpcClient()
    const client = createStableLogicalRpcClient(relay, 'relay')
    let authenticated = false
    const lan = createFakeRpcClient({
      getState: () => (authenticated ? 'connected' : 'handshaking')
    })
    const dialed: string[] = []
    const follower = createHostDirectEndpointFollower({
      client,
      preferLan: { readNetwork: async () => null, log: () => {} },
      hostId: 'h1',
      saved: { endpoint: TAILNET, directEndpointOrigin: 'host' },
      openDirect(endpoint) {
        dialed.push(endpoint)
        return endpoint === LAN ? lan : createFakeRpcClient({ getState: () => 'connecting' })
      },
      isForeground: () => true,
      onRelay: () => client.getActivePath() === 'relay',
      now: Date.now
    })
    follower.onConnected()
    await vi.waitFor(() => expect(relay.requests).toHaveLength(1))
    relay.requests[0]!.resolve({ id: '1', ok: true, result: { v: 1, endpoints: [TAILNET, LAN] } })
    await vi.waitFor(() => expect(dialed).toEqual([LAN]))
    await client.migrateTo(peer, 'p2p')
    follower.onConnected()
    const output: unknown[] = []
    client.subscribe('terminal.subscribe', { terminal: 'term' }, (entry) => output.push(entry))
    const chunk = client.sendRequest('files.readChunk', {})
    expect(follower.directEndpoint()).toBe(TAILNET)
    authenticated = true
    lan.pushState('connected')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(client.getActivePath()).toBe('p2p')
    peer.streams[0]!.emit('before')
    peer.requests[0]!.resolve({ id: '2', ok: true, result: { bytesRead: 1 } })
    expect(await chunk).toMatchObject({ ok: true, result: { bytesRead: 1 } })
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(LAN))
    expect(client.getActivePath()).toBe('lan')
    peer.streams[0]!.emit('late')
    lan.streams[0]!.emit('after')
    expect(output).toEqual(['before', 'after'])
    follower.stop()
    client.close()
  })

  it('never dials with direct disabled or adopts a rejected LAN session', async () => {
    await savedRow(TAILNET)
    const peer = createFakeRpcClient()
    const client = createStableLogicalRpcClient(peer, 'p2p')
    const dialed: string[] = []
    const options = {
      client,
      hostId: 'h1',
      saved: { endpoint: TAILNET, directEndpointOrigin: 'host' as const },
      preferLan: { readNetwork: async () => null, log: () => {} },
      isForeground: () => true,
      onRelay: () => false,
      now: Date.now,
      openDirect(endpoint: string) {
        dialed.push(endpoint)
        const direct = createFakeRpcClient({ getState: () => 'handshaking' })
        queueMicrotask(() => direct.pushState('auth-failed'))
        return direct
      }
    }
    const disabled = createHostDirectEndpointFollower({ ...options, allowDirect: false })
    disabled.onConnected()
    disabled.onNetworkMoved()
    disabled.refresh()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(peer.requests).toHaveLength(0)
    expect(dialed).toEqual([])
    disabled.stop()
    const follower = createHostDirectEndpointFollower(options)
    follower.onConnected()
    await vi.waitFor(() => expect(peer.requests).toHaveLength(1))
    peer.requests[0]!.resolve({ id: '1', ok: true, result: { v: 1, endpoints: [TAILNET, LAN] } })
    await vi.waitFor(() => expect(dialed).toEqual([LAN, TAILNET]))
    expect(client.getActivePath()).toBe('p2p')
    expect(follower.directEndpoint()).toBe(TAILNET)
    follower.stop()
    client.close()
  })

  it('falls back from LAN through Relay to authenticated Tailscale and returns on network change', async () => {
    await savedRow(LAN)
    const relay = createFakeRpcClient()
    const tail = createFakeRpcClient()
    const client = createStableLogicalRpcClient(relay, 'relay')
    let home = false
    const follower = createHostDirectEndpointFollower({
      client,
      hostId: 'h1',
      saved: { endpoint: LAN, directEndpointOrigin: 'host' },
      preferLan: { readNetwork: async () => null, log: () => {} },
      isForeground: () => true,
      onRelay: () => client.getActivePath() === 'relay',
      now: Date.now,
      openDirect(endpoint) {
        if (endpoint === TAILNET) {
          return tail
        }
        if (home) {
          return createFakeRpcClient()
        }
        const dead = createFakeRpcClient({ getState: () => 'connecting' })
        queueMicrotask(() => dead.pushState('disconnected'))
        return dead
      }
    })
    const answer = async (session: typeof relay) => {
      await vi.waitFor(() => expect(session.requests).toHaveLength(1))
      session.requests[0]!.resolve({
        id: '1',
        ok: true,
        result: { v: 1, endpoints: [TAILNET, LAN] }
      })
    }
    follower.onConnected()
    await answer(relay)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(TAILNET))
    expect(client.getActivePath()).toBe('tailscale')
    home = true
    follower.onNetworkMoved()
    await answer(tail)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(LAN))
    expect(client.getActivePath()).toBe('lan')
    follower.stop()
    client.close()
  })

  function follow(args: {
    saved: string
    answering: ReadonlySet<string>
    onRelay: () => boolean
    now?: () => number
  }) {
    const host = createFakeRpcClient()
    const dialed: string[] = []
    const settle: (() => void)[] = []
    const follower = createHostDirectEndpointFollower({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the follower only reads state and sends requests.
      client: host as unknown as StableLogicalRpcClient,
      hostId: 'h1',
      saved: { endpoint: args.saved, directEndpointOrigin: 'host' },
      openDirect: (endpoint) => {
        dialed.push(endpoint)
        const direct = createFakeRpcClient({ getState: () => 'connecting' })
        settle.push(() =>
          direct.pushState(args.answering.has(endpoint) ? 'connected' : 'disconnected')
        )
        return direct
      },
      isForeground: () => true,
      onRelay: args.onRelay,
      now: args.now ?? (() => 1_000)
    })
    const answer = async (read: number, endpoints: readonly string[]): Promise<void> => {
      await vi.waitFor(() => expect(host.requests).toHaveLength(read))
      host.requests[read - 1]!.resolve({
        id: String(read),
        ok: true,
        result: { v: 1, endpoints }
      })
    }
    // Each dial settles when the test says so, so a path change can land mid-dial.
    const settleDial = async (count: number): Promise<void> => {
      await vi.waitFor(() => expect(settle).toHaveLength(count))
      settle[count - 1]!()
    }
    return { follower, dialed, answer, settleDial, reads: () => host.requests.length }
  }

  it('moves a LAN row onto Tailscale when LAN stops answering away from home', async () => {
    await savedRow(LAN)
    const { follower, dialed, answer, settleDial } = follow({
      saved: LAN,
      answering: new Set([TAILNET]),
      onRelay: () => true
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await settleDial(2)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(TAILNET))
    expect(dialed).toEqual([LAN, TAILNET])
    expect(await loadStoredHostProfiles()).toEqual([expect.objectContaining({ endpoint: TAILNET })])
    follower.stop()
  })

  it('moves a Tailscale row onto LAN at home when Tailscale is off', async () => {
    await savedRow(TAILNET)
    const { follower, dialed, answer, settleDial } = follow({
      saved: TAILNET,
      answering: new Set([LAN]),
      onRelay: () => true
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(LAN))
    expect(dialed).toEqual([LAN])
    follower.stop()
  })

  it('prefers LAN even when Tailscale answers', async () => {
    await savedRow(TAILNET)
    const { follower, dialed, answer, settleDial } = follow({
      saved: TAILNET,
      answering: new Set([TAILNET, LAN]),
      onRelay: () => true
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([LAN])
    expect(follower.directEndpoint()).toBe(LAN)
    expect(await loadStoredHostProfiles()).toEqual([expect.objectContaining({ endpoint: LAN })])
    follower.stop()
  })

  it('stops dialing the other path once direct carries the session again', async () => {
    await savedRow(LAN)
    let onRelay = true
    const { follower, dialed, answer, settleDial } = follow({
      saved: LAN,
      answering: new Set([TAILNET]),
      onRelay: () => onRelay
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await vi.waitFor(() => expect(dialed).toEqual([LAN]))
    onRelay = false
    await settleDial(1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([LAN])
    follower.stop()
  })

  it('does not redial on every reconnect of a flapping Relay', async () => {
    await savedRow(LAN)
    let now = 1_000
    const { follower, dialed, answer, settleDial } = follow({
      saved: LAN,
      answering: new Set(),
      onRelay: () => true,
      now: () => now
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await settleDial(2)
    // Let the round finish and book its throttle before Relay reconnects.
    await new Promise((resolve) => setTimeout(resolve, 0))
    now += 5_000
    follower.onConnected()
    await answer(2, [TAILNET, LAN])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([LAN, TAILNET])
    // Once the throttle lapses, a new connection tries again.
    now += 60_000
    follower.onConnected()
    await answer(3, [TAILNET, LAN])
    await vi.waitFor(() => expect(dialed).toEqual([LAN, TAILNET, LAN]))
    follower.stop()
  })

  it('tries again at once when the phone arrives on a network where the desktop answers', async () => {
    await savedRow(TAILNET)
    let now = 1_000
    const answering = new Set<string>()
    const { follower, dialed, answer, settleDial } = follow({
      saved: TAILNET,
      answering,
      onRelay: () => true,
      now: () => now
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await settleDial(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Home Wi-Fi joins seconds later, well inside the throttle that round booked.
    now += 5_000
    answering.add(LAN)
    follower.onNetworkMoved()
    await answer(2, [TAILNET, LAN])
    await settleDial(3)
    await vi.waitFor(() => expect(follower.directEndpoint()).toBe(LAN))
    expect(dialed).toEqual([LAN, TAILNET, LAN])
    follower.stop()
  })

  it('drops a dial still in flight from the old network and starts over', async () => {
    await savedRow(LAN)
    const { follower, dialed, answer } = follow({
      saved: LAN,
      answering: new Set(),
      onRelay: () => true
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await vi.waitFor(() => expect(dialed).toEqual([LAN]))
    // The old dial never settles; only the abort lets the new network's round begin.
    follower.onNetworkMoved()
    await answer(2, [TAILNET, LAN])
    await vi.waitFor(() => expect(dialed).toEqual([LAN, LAN]))
    follower.stop()
  })

  it('makes one round per network change, and none off Relay', async () => {
    await savedRow(LAN)
    let now = 1_000
    let onRelay = true
    const { follower, dialed, answer, settleDial, reads } = follow({
      saved: LAN,
      answering: new Set(),
      onRelay: () => onRelay,
      now: () => now
    })
    follower.onNetworkMoved()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await settleDial(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    now += 5_000
    follower.refresh()
    await answer(2, [TAILNET, LAN])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([LAN, TAILNET])
    // Direct carries the session: a network change asks the desktop nothing.
    onRelay = false
    follower.onNetworkMoved()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads()).toBe(2)
    expect(dialed).toEqual([LAN, TAILNET])
    follower.stop()
  })

  it('keeps a LAN row that still answers and does not redial it on every focus', async () => {
    await savedRow(LAN)
    let now = 1_000
    const { follower, dialed, answer, settleDial } = follow({
      saved: LAN,
      answering: new Set([LAN, TAILNET]),
      onRelay: () => true,
      now: () => now
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    now += 5_000
    follower.refresh()
    await answer(2, [TAILNET, LAN])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([LAN])
    expect(follower.directEndpoint()).toBe(LAN)
    follower.stop()
  })

  it('never dials the other path while the saved endpoint is carrying the session', async () => {
    await savedRow(LAN)
    const { follower, dialed, answer } = follow({
      saved: LAN,
      answering: new Set([TAILNET]),
      onRelay: () => false
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(dialed).toEqual([])
    follower.stop()
  })

  it('keeps the saved endpoint when direct comes back while the other path is dialing', async () => {
    await savedRow(LAN)
    let onRelay = true
    const { follower, dialed, answer, settleDial } = follow({
      saved: LAN,
      answering: new Set([TAILNET]),
      onRelay: () => onRelay
    })
    follower.onConnected()
    await answer(1, [TAILNET, LAN])
    await settleDial(1)
    await vi.waitFor(() => expect(dialed).toEqual([LAN, TAILNET]))
    onRelay = false
    await settleDial(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(follower.directEndpoint()).toBe(LAN)
    expect(await loadStoredHostProfiles()).toEqual([expect.objectContaining({ endpoint: LAN })])
    follower.stop()
  })
})
