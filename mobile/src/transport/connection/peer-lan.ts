import type { StableLogicalRpcClient } from './stable-logical-rpc-client'

// Presentation only. Routing and recovery still own a P2P session.
const local = new WeakMap<object, number>()
const listeners = new WeakMap<object, Set<() => void>>()

export function displayRoute(
  client: Partial<Pick<StableLogicalRpcClient, 'getActivePath' | 'getGeneration'>>
) {
  const path = client.getActivePath?.()
  return path === 'p2p' && isLocalPeer(client) ? 'lan' : path
}

function isLocalPeer(client: Partial<Pick<StableLogicalRpcClient, 'getGeneration'>>) {
  return local.has(client) && local.get(client) === client.getGeneration?.()
}

export function reportPeerNetwork(
  client: StableLogicalRpcClient,
  generation: number,
  lan: boolean
) {
  if (
    client.getGeneration() !== generation ||
    client.getActivePath() !== 'p2p' ||
    isLocalPeer(client) === lan
  ) {
    return
  }
  if (lan) {
    local.set(client, generation)
  } else {
    local.delete(client)
  }
  listeners.get(client)?.forEach((listener) => listener())
}

export function onPeerNetwork(client: object, listener: () => void) {
  const group = listeners.get(client) ?? new Set<() => void>()
  listeners.set(client, group)
  group.add(listener)
  return () => group.delete(listener)
}
