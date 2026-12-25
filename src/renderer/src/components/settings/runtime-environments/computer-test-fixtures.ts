import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { ComponentFixture } from '../../../component-fixtures/component-fixture'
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
    endpoints: [{ id: `${id}-ws`, kind: 'websocket', label: name, endpoint: address }],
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
  environment('lake', '湖畔小主机', 'apimes-desktop:lake'),
  environment('away', 'Studio Mini', 'apimes-desktop:away'),
  environment('blocked', 'Office', 'apimes-desktop:blocked'),
  environment(
    'long',
    'Design and Photography Studio — Main Editing Workstation • Production Team',
    'apimes-desktop:long'
  )
]
export const computerUpdates = updates(computers, [
  'current',
  'available',
  'current',
  'current',
  'current'
])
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

for (const server of computers.slice(2)) {
  computerUpdates.set(server.id, {
    ...computerUpdates.get(server.id)!,
    currentVersion: '0.0.4',
    targetVersion: '0.0.4'
  })
}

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

export function computerFixtureOptions(
  language: 'zh' | 'en',
  count: number,
  days: number,
  width: number,
  trial: boolean
): Pick<ComponentFixture, 'width' | 'store' | 'setup'> {
  const now = Date.now()
  return {
    width,
    store: {
      settings: { ...getDefaultSettings('/tmp'), machineName: 'Studio Pro', uiLanguage: language },
      runtimeEnvironments: computers,
      runtimeEnvironmentCatalogHydrated: true,
      remoteServerUpdates: computerUpdates,
      orcaProfileAuthStatus: {
        activeProfileId: 'fixture',
        configured: true,
        state: 'connected',
        persistence: 'memory-only',
        capabilities: {
          flags: {},
          refreshedAt: now,
          studioPlan: { trialDays: 7, trial, expiresAt: now + days * 86400000 }
        }
      }
    },
    setup() {
      stubActiveLinks(0)()
      window.api.updater.getVersion = async () => '0.0.4'
      window.api.runtimeEnvironments.desktopRemote = async () => ({
        enabled: true,
        devices: [
          ...computers.map((e) => ({
            name: e.name,
            id: e.id,
            environmentId: e.id,
            error: e.id === 'blocked' ? ('desktop_account_limit' as const) : undefined,
            route:
              e.id === 'amber'
                ? ('relay' as const)
                : e.id === 'lake'
                  ? ('peer' as const)
                  : e.id === 'long'
                    ? ('direct' as const)
                    : undefined
          })),
          ...['Design Laptop', 'Studio Mini', 'Notebook'].slice(0, count).map((name, index) => ({
            name,
            id: `controller-${index}`,
            online: index === 0 && days > 0,
            route: index === 0 ? ('direct' as const) : ('relay' as const),
            lastConnectedAt: now - 3600000 * (index + 1)
          }))
        ]
      })
    }
  }
}
