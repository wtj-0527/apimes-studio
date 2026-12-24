import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RemoteServerUpdateEntry } from '../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
export function environment(
  id: string,
  name: string,
  address: string
): PublicKnownRuntimeEnvironment {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    runtimeId: null,
    endpoints: [{ id: `${id}-ws`, kind: 'websocket', label: 'WebSocket', endpoint: address }],
    preferredEndpointId: `${id}-ws`
  }
}

function update(
  server: PublicKnownRuntimeEnvironment,
  phase: RemoteServerUpdateEntry['phase']
): RemoteServerUpdateEntry {
  return {
    environmentId: server.id,
    name: server.name,
    phase,
    currentVersion: '1.8.0',
    targetVersion: '1.9.0',
    progress: phase === 'downloading' ? 0.4 : null,
    runtimeId: null,
    liveTabCount: 0,
    liveLeafCount: 0,
    support: null,
    error: null
  }
}

export function updates(
  list: PublicKnownRuntimeEnvironment[],
  phases: RemoteServerUpdateEntry['phase'][]
): Map<string, RemoteServerUpdateEntry> {
  return new Map(list.map((server, index) => [server.id, update(server, phases[index])]))
}

export const computers = [
  environment('amber', '琥珀工作室', 'apimes-desktop:amber'),
  environment('lake', '湖畔小主机', 'apimes-desktop:lake')
]
export const computerUpdates = updates(computers, ['current', 'available'])
computerUpdates.set('amber', {
  ...computerUpdates.get('amber')!,
  currentVersion: '0.0.4',
  clientVersion: '0.0.4-nightly.309',
  targetVersion: '0.0.4'
})
computerUpdates.set('lake', {
  ...computerUpdates.get('lake')!,
  currentVersion: '0.0.3',
  targetVersion: '0.0.4'
})

export function stubActiveLinks(count: number | null): () => void {
  return () => {
    let activeCount = count
    window.api.mobile.onDevicesChanged = (callback) => {
      const listener = (event: Event): void => {
        if (
          event instanceof CustomEvent &&
          (typeof event.detail === 'number' || event.detail === null)
        ) {
          activeCount = event.detail
          callback()
        }
      }
      window.addEventListener('fixture-runtime-grants-change', listener)
      return () => window.removeEventListener('fixture-runtime-grants-change', listener)
    }
    window.api.mobile.listRuntimeAccessGrants = async () => {
      if (activeCount === null) {
        throw new Error('Fixture grant count unavailable')
      }
      return {
        grants: Array.from({ length: activeCount }, (_, index) => ({
          deviceId: `device-${index}`,
          name: `Device ${index + 1}`,
          createdAt: 1,
          lastSeenAt: null
        }))
      }
    }
  }
}
