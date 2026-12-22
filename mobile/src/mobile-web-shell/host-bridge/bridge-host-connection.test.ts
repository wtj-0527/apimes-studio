import { it, expect } from 'vitest'
import { BridgeConnectionCache } from '../bridge/client-state/bridge-client-connection-cache'
import { BridgeConnectionSnapshotSchema } from '../bridge/protocol/bridge-connection-snapshot'
import { createFakeRpcClient } from '../test-support/bridge-host-test-fakes'
import {
  recordHostDescriptor,
  forgetHostDescriptor
} from '../../host-descriptors/host-descriptor-store'
import { bridgeHostConnection } from './bridge-host-connection'
import { createBridgeVerdictHold } from './bridge-host-verdict-hold'

it('replaces a persisted trial with an explicit clear on the same page and connection', () => {
  const host = {
    id: 'host',
    name: 'Host',
    endpoint: 'ws://localhost',
    lastConnected: 0,
    relayTrialEndsAt: 42
  }
  const bridge = bridgeHostConnection(
    createFakeRpcClient(),
    host,
    createBridgeVerdictHold(undefined, () => {})
  )
  const cache = new BridgeConnectionCache()
  const read = cache.pathSource().getRelayTrialEndsAt
  cache.prime(BridgeConnectionSnapshotSchema.parse(bridge.snapshot()))
  expect(read?.()).toBe(42)
  const stop = bridge.subscribe((_, snapshot) =>
    cache.applyPath(BridgeConnectionSnapshotSchema.parse(snapshot))
  )
  try {
    recordHostDescriptor(host.id, { machineName: null, platform: null, relayTrialEndsAt: null })
    expect(read?.()).toBeNull()
  } finally {
    stop()
    forgetHostDescriptor(host.id)
  }
})
