import { onPeerNetwork } from './peer-lan'
import { LogicalRequests } from './logical-requests'
import { disconnectPeer } from './peer-download'
import type { ConnectionState } from './connection-state'
import type { RpcClient } from '../rpc/rpc-client-contract'
import {
  bindLogicalSessionListeners,
  createMigrationAbortSubscription,
  endMigrationDialForwarding,
  forwardMigrationDialState
} from './migration-dial-state-forwarder'
import { waitForAuthenticated } from '../relay/replacement-session-authentication'
import { LogicalClientConnectionPath } from './logical-client-connection-path'
import type { StableLogicalRpcClient } from './logical-client-contract'
import { LogicalClientSuspendedError } from './logical-client-suspended-error'
import { attachLogicalSubscription } from '../rpc/rpc-client-terminal-subscription'

export type MobileConnectionPath = 'lan' | 'tailscale' | 'relay' | 'p2p'

type SubscriptionRecord = {
  method: string
  params: unknown
  listener: (result: unknown) => void
  options?: Parameters<RpcClient['subscribe']>[3]
  disposePhysical: (() => void) | null
  cancelled: boolean
}

export type { StableLogicalRpcClient } from './logical-client-contract'
export function createStableLogicalRpcClient(
  initialSession: RpcClient,
  initialPath: MobileConnectionPath
): StableLogicalRpcClient {
  let activeSession = initialSession
  let activePath = initialPath
  let generation = 1
  const requests = new LogicalRequests()
  let closed = false
  let suspended = false
  let nextSubscriptionId = 0
  let activeSessionUnsubscribe: (() => void) | null = null
  const subscriptions = new Map<number, SubscriptionRecord>()
  const stateListeners = new Set<(state: ConnectionState) => void>()
  const inboundListeners = new Set<() => void>()
  let state = initialSession.getState()
  const connectionPath = new LogicalClientConnectionPath(() => state === 'connected')

  bindActiveState(initialSession, generation)

  const logical: StableLogicalRpcClient = {
    sendRequest(method, params, options) {
      if (closed) {
        return Promise.reject(new Error('Client closed'))
      }
      if (suspended) {
        return Promise.reject(new LogicalClientSuspendedError())
      }
      return requests.send(logical, activeSession, () => suspended, method, params, options)
    },

    subscribe(method, params, listener, options) {
      if (closed) {
        return () => {}
      }
      const id = ++nextSubscriptionId
      const record: SubscriptionRecord = {
        method,
        params,
        listener,
        options,
        disposePhysical: null,
        cancelled: false
      }
      subscriptions.set(id, record)
      if (!suspended) {
        attachSubscription(record, activeSession, generation)
      }
      return () => {
        if (record.cancelled) {
          return
        }
        record.cancelled = true
        record.disposePhysical?.()
        record.disposePhysical = null
        subscriptions.delete(id)
      }
    },

    updateTerminalSubscriptionViewport(terminal, viewport) {
      for (const record of subscriptions.values()) {
        if (
          record.params &&
          typeof record.params === 'object' &&
          'terminal' in record.params &&
          record.params.terminal === terminal
        ) {
          record.params = { ...record.params, viewport }
        }
      }
      if (!suspended) {
        activeSession.updateTerminalSubscriptionViewport(terminal, viewport)
      }
    },

    getState: () => state,
    getReconnectAttempt: () => connectionPath.reconnectAttempt(activeSession.getReconnectAttempt()),
    getLastConnectedAt: () => activeSession.getLastConnectedAt(),
    getLastInboundAt: () => activeSession.getLastInboundAt?.() ?? null,
    getTranscriptHashB64: () => activeSession.getTranscriptHashB64?.() ?? null,
    isDeviceKeyAuthenticated: () => activeSession.isDeviceKeyAuthenticated?.() ?? false,
    getAuthenticatedDeviceKeyId: () => activeSession.getAuthenticatedDeviceKeyId?.() ?? null,
    onInbound: (listener) => (
      inboundListeners.add(listener),
      () => inboundListeners.delete(listener)
    ),
    onStateChange: (listener) => (
      stateListeners.add(listener),
      () => stateListeners.delete(listener)
    ),
    notifyForeground: (reason) => !suspended && activeSession.notifyForeground(reason),
    probeLivenessNow: () => !suspended && activeSession.probeLivenessNow?.(),
    close() {
      if (closed) {
        return
      }
      closed = true
      activeSessionUnsubscribe?.()
      activeSessionUnsubscribe = null
      for (const record of subscriptions.values()) {
        record.disposePhysical?.()
      }
      subscriptions.clear()
      // Let physical close distinguish unwritten requests from delivery-unknown written requests.
      activeSession.close()
      publishState('disconnected')
    },

    resumeDial(session, path) {
      if (closed || !suspended) {
        session.close()
        return
      }
      generation++
      activeSession = session
      activePath = path
      suspended = false
      bindActiveState(session, generation)
      for (const record of subscriptions.values()) {
        if (!record.options?.holdReplay?.(() => resumeHeld(record))) {
          attachSubscription(record, session, generation)
        }
      }
      publishState(session.getState())
    },
    suspendActiveSession() {
      if (closed || suspended) {
        return
      }
      suspended = true
      activeSessionUnsubscribe?.()
      activeSessionUnsubscribe = null
      for (const record of subscriptions.values()) {
        record.disposePhysical?.()
        record.disposePhysical = null
      }
      // Physical close must preserve delivery uncertainty for requests interrupted by suspension.
      activeSession.close()
      publishState('disconnected')
    },

    async migrateTo(nextSession, path, timeoutMs = 12_000, shouldAbort, extraSubscribeAbort) {
      if (closed) {
        nextSession.close()
        throw new Error('Client closed')
      }
      // Name the pending path even when the old session is already reconnecting and needs no forwarded phase.
      if (suspended || state !== 'connected') {
        connectionPath.setMigration(path)
      }
      const forwarder = forwardMigrationDialState({
        session: nextSession,
        snapshot: () => ({ state, suspended }),
        // Ignore late dial phases after close so they cannot revive the disconnected state, and while
        // a refused, offline or signed-out verdict stands: it outranks them, and each would re-project Home.
        publish: (next) => {
          if (!closed && !connectionPath.holdsSteadyVerdict()) {
            publishState(next)
          }
        }
      })
      const finishForwarding = (failed: boolean): void =>
        endMigrationDialForwarding({
          forwarder,
          failed,
          state,
          clearMigration: () => connectionPath.setMigration(null),
          publishDisconnected: () => publishState('disconnected')
        })
      try {
        const subscribeAbort = shouldAbort
          ? createMigrationAbortSubscription(stateListeners, inboundListeners, extraSubscribeAbort)
          : undefined
        await waitForAuthenticated(nextSession, timeoutMs, shouldAbort, subscribeAbort)
        // Optional upgrades wait for correlated replies, including staged and peer download chunks.
        if (path !== 'relay' && state === 'connected' && shouldAbort && requests.busy()) {
          await requests.waitForIdle()
          if (requests.busy() || nextSession.getState() !== 'connected') {
            throw new Error('Session changed')
          }
        }
        if (closed) {
          throw new Error('Client closed')
        }
        // Respect first-authenticated-wins; a stale replacement must not close a live winner.
        if (shouldAbort?.()) {
          throw new Error('migration superseded')
        }
      } catch (error) {
        finishForwarding(true)
        nextSession.close()
        throw error
      }
      finishForwarding(false)
      const previous = activeSession
      const previousSessionUnsubscribe = activeSessionUnsubscribe
      const nextGeneration = generation + 1

      // Replay before closing the old session; fence callbacks until this generation becomes current.
      for (const record of subscriptions.values()) {
        const disposePrevious = record.disposePhysical
        record.disposePhysical = null
        if (!record.options?.holdReplay?.(() => resumeHeld(record))) {
          attachSubscription(record, nextSession, nextGeneration)
        }
        disposePrevious?.()
      }
      disconnectPeer(logical)
      generation = nextGeneration
      activeSession = nextSession
      activePath = path
      suspended = false
      previousSessionUnsubscribe?.()
      bindActiveState(nextSession, nextGeneration)
      state = nextSession.getState()
      connectionPath.clearAfterConnected()
      for (const listener of stateListeners) {
        listener(state)
      }
      // Only the physical sender knows whether a pending request reached the wire.
      previous.close()
    },

    getActivePath: () => activePath,
    // Clear pending path when the previous session recovers mid-dial.
    getPendingPath: () => connectionPath.pending(),
    setRecoveryPath: (path, attempt) => connectionPath.setRecovery(path, attempt),
    setRecoveryAttempt: (attempt) => connectionPath.setRecoveryAttempt(attempt),
    setPairingRejected: (rejected) => connectionPath.setPairingRejected(rejected),
    isPairingRejected: () => connectionPath.isPairingRejected(),
    setRelayHostReachability: (reachability) =>
      connectionPath.setRelayHostReachability(reachability),
    getRelayHostReachability: () => connectionPath.getRelayHostReachability(),
    noteRelayRefusal: () => connectionPath.noteRelayRefusal(),
    getRelayRefusedAt: () => connectionPath.getRelayRefusedAt(),
    onConnectionPathChange(listener) {
      const off = connectionPath.subscribe(listener)
      const offPeer = onPeerNetwork(logical, listener)
      return () => {
        off()
        offPeer()
      }
    },
    getGeneration: () => generation
  }

  return logical

  function attachSubscription(
    record: SubscriptionRecord,
    session: RpcClient,
    subscriptionGeneration: number
  ): void {
    record.disposePhysical = attachLogicalSubscription(
      session,
      record,
      () => !closed && !record.cancelled && generation === subscriptionGeneration
    )
  }

  function resumeHeld(record: SubscriptionRecord): void {
    if (!closed && !suspended && !record.cancelled) {
      attachSubscription(record, activeSession, generation)
    }
  }

  function bindActiveState(session: RpcClient, sessionGeneration: number): void {
    activeSessionUnsubscribe = bindLogicalSessionListeners({
      session,
      isCurrent: () => !closed && generation === sessionGeneration && session === activeSession,
      onState: publishState,
      onInbound: () => inboundListeners.forEach((listener) => listener())
    })
  }

  function publishState(next: ConnectionState): void {
    if (state === next) {
      return
    }
    state = next
    if (next !== 'connected') {
      disconnectPeer(logical)
    }
    if (next === 'connected') {
      connectionPath.clearAfterConnected()
    }
    stateListeners.forEach((listener) => listener(next))
  }
}
