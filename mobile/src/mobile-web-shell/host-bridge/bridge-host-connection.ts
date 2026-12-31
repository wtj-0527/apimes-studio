import {
  hostRelayTrialEnd,
  subscribeHostDescriptor
} from '../../host-descriptors/host-descriptor-store'
import type { BridgeInitHost } from '../bridge/protocol/bridge-envelope'
import type { BridgeConnectionSnapshot } from '../bridge/protocol/bridge-connection-snapshot'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { BridgeVerdictHold } from './bridge-host-verdict-hold'

export function bridgeHostConnection(
  client: RpcClient,
  /** None: the app's own page, which belongs to no computer. */
  host: BridgeInitHost | undefined,
  verdict: BridgeVerdictHold
) {
  // Use the event’s state; listeners can run before the mirrored getter updates.
  const snapshot = (state?: ConnectionState) => ({
    ...verdict.snapshot(client, state),
    relayTrialEndsAt: host && hostRelayTrialEnd(host)
  })
  function subscribe(
    publish: (type: 'state' | 'connectionPath', connection: BridgeConnectionSnapshot) => void
  ) {
    const stopState = client.onStateChange((state) => publish('state', snapshot(state)))
    const path = () => publish('connectionPath', snapshot())
    const stopPath = client.onConnectionPathChange?.(path)
    let trialEnd = host && hostRelayTrialEnd(host)
    const stopDescriptor =
      host &&
      subscribeHostDescriptor(host.id, () => {
        const next = hostRelayTrialEnd(host)
        if (next !== trialEnd) {
          trialEnd = next
          path()
        }
      })
    return () => {
      stopState()
      stopPath?.()
      stopDescriptor?.()
    }
  }
  return { snapshot, subscribe }
}
