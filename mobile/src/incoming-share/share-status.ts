import { CHAT_RESUME_CAPABILITY } from '../../../src/shared/agent-session/agent-session-attachments'
import { hostConnectionEpoch, type HostStatusClient } from '../query/host-status-query'
import { startRuntimeStatusProbe } from '../transport/connection/runtime-status-probe'

export type ShareHost = { id: string; name: string }
type Connection = { hostId: string; client: HostStatusClient; state: string }

export function watchShareSupport(
  connections: readonly Connection[],
  publish: (support: ReadonlyMap<string, boolean>) => void
) {
  const results = new Map<string, boolean>()
  publish(new Map())
  const stops = connections.map(({ hostId, client, state }) => {
    if (state !== 'connected') {
      return
    }
    const epoch = hostConnectionEpoch(client)
    return startRuntimeStatusProbe(client, (status) => {
      if (
        client.getState?.() !== 'connected' ||
        epoch !== hostConnectionEpoch(client) ||
        !status?.capabilities
      ) {
        return
      }
      results.set(hostId, status.capabilities.includes(CHAT_RESUME_CAPABILITY))
      publish(new Map(results))
    })
  })
  return () => stops.forEach((stop) => stop?.())
}

export function shareSupport(hosts: readonly ShareHost[], results: ReadonlyMap<string, boolean>) {
  if (hosts.some((h) => results.get(h.id))) {
    return 'ready'
  }
  return hosts.length && hosts.every((h) => results.get(h.id) === false) ? 'update' : 'pending'
}
