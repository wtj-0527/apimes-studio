import type { MobileRelayPairingProvider } from '../rpc/server/runtime-rpc-pairing-types'
import type { DesktopRelayService } from './desktop-relay-service'
import { provisionDroppingRefusedRelayPhone } from './pairing/refused-relay-phone'
import { errorMessage } from '../../../shared/errors/error-message'

type RelayProviderHost = {
  setMobileRelayPairingProvider(provider: MobileRelayPairingProvider | null): void
  revokeMobileDevice(deviceId: string): Promise<{ revoked: boolean }>
}

export type DesktopRelayServiceInstallerOptions = {
  runtimeRpc: RelayProviderHost
  // App-owned fetchers must not run ahead of the persisted proxy.
  whenNetworkReady: Promise<unknown>
  // Quit/relaunch fencing: a fenced host never installs a new service.
  isFenced: () => boolean
  // Returns null when this build has no cloud auth; throws on a failed construction.
  create: () => Promise<DesktopRelayService | null> | DesktopRelayService | null
  onInstalled: (service: DesktopRelayService) => void
}

export type DesktopRelayServiceInstaller = {
  ensure(): Promise<boolean>
  // Sign-out: refuse installs, including one already waiting, until the next auth change.
  suspend(): void
  authChanged(): Promise<boolean>
}

function pairingProviderFor(
  service: DesktopRelayService,
  host: RelayProviderHost
): MobileRelayPairingProvider {
  return {
    createPairingRelay: (relayDeviceId, kind) => service.createPairingRelay(relayDeviceId, kind),
    onDeviceRevokeQueued: (item) => service.onDeviceRevokeQueued(item),
    onDemandStateChanged: () => service.demandStateChanged(),
    getEndpoints: (context, params) => service.getEndpoints(context, params),
    provisionRelay: (context, params) =>
      provisionDroppingRefusedRelayPhone(
        context,
        () => service.provisionRelay(context, params),
        async (deviceId) => (await host.revokeMobileDevice(deviceId)).revoked
      )
  }
}

// Demand retries construction after proxy/auth readiness; one failed launch install must not require restart.
export function createDesktopRelayServiceInstaller(
  options: DesktopRelayServiceInstallerOptions
): DesktopRelayServiceInstaller {
  let installed: DesktopRelayService | null = null
  let pending: Promise<boolean> | null = null
  let suspended = false
  const install = async (): Promise<boolean> => {
    await options.whenNetworkReady
    if (installed || suspended || options.isFenced()) {
      return installed !== null
    }
    try {
      const service = await options.create()
      if (!service) {
        return false
      }
      if (installed || suspended || options.isFenced()) {
        // Construction already subscribed it to system wakes.
        service.stop()
        return installed !== null
      }
      installed = service
      options.onInstalled(service)
      options.runtimeRpc.setMobileRelayPairingProvider(
        pairingProviderFor(service, options.runtimeRpc)
      )
      service.start()
      return true
    } catch (error) {
      console.warn('[relay] Desktop relay startup unavailable:', errorMessage(error))
      return false
    }
  }
  const ensure = (): Promise<boolean> => {
    if (installed) {
      return Promise.resolve(true)
    }
    pending ??= install().finally(() => {
      pending = null
    })
    return pending
  }
  return {
    ensure,
    suspend: () => {
      suspended = true
    },
    authChanged: () => {
      suspended = false
      return ensure()
    }
  }
}
