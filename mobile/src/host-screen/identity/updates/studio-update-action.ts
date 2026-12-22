import { updaterCheck } from './host-orca-update-operations'
import type { CardAction } from '../../../../../src/shared/updater/update-card'
import type { RemoteServerUpdaterSnapshot } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import { connectedClient, hostOrcaUpdateTarget } from './host-orca-update-transport'
import { runHostOrcaUpdaterStage, readHostOrcaUpdateState } from './host-orca-update'
export async function sendStudioAction(
  connections: RpcClientContextValue,
  hostId: string,
  snapshot: RemoteServerUpdaterSnapshot,
  action: CardAction | 'check'
): Promise<void> {
  const card = snapshot.card
  if (
    !card ||
    readHostOrcaUpdateState(hostId).snapshot?.card?.revision !== card.revision ||
    hostOrcaUpdateTarget(hostId).server
  ) {
    throw new Error('update_changed')
  }
  await runHostOrcaUpdaterStage(connections, hostId, async () => {
    const client = connectedClient(connections, hostId)
    const params =
      action === 'check'
        ? {}
        : { card: { runtimeId: snapshot.runtimeId, revision: card.revision, action } }
    const next = updaterCheck.interpret(await updaterCheck.request(client, params))
    return next
  })
}
