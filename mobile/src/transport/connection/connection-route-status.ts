import type { ConnectionState } from './connection-state'
import type { MobileConnectionPath } from './stable-logical-rpc-client'

// What a computer's connection is doing now, as the phone names it.
export type NetworkStatus =
  | 'relay'
  | 'direct'
  | 'p2p'
  | 'offline'
  | 'connecting'
  | 'reconnecting'
  | 'auth'
  | 'unknown'
  | 'empty'
  | 'loading'

export function currentPath(
  state: ConnectionState,
  path: MobileConnectionPath | 'p2p' | undefined
): NetworkStatus {
  switch (state) {
    case 'connected':
      if (path === 'lan' || path === 'tailscale') {
        return 'direct'
      }
      return path === 'relay' || path === 'p2p' ? path : 'unknown'
    case 'auth-failed':
      return 'auth'
    case 'disconnected':
      return 'offline'
    case 'reconnecting':
      return 'reconnecting'
    case 'connecting':
    case 'handshaking':
      return 'connecting'
  }
}
