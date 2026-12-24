import { onHostDeviceKeyMutated } from '../../host-credentials/host-device-key-store'
import { readHostDeviceToken } from '../../host-credentials/host-device-token-store'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { pairedPeerFingerprint } from '../../transport/encryption/paired-peer-fingerprint'
import { createStableLogicalRpcClient } from '../../transport/connection/stable-logical-rpc-client'
import {
  createUndialableDirectClient,
  skipsDirectEndpoint
} from '../../transport/connection/undialable-direct-endpoint'
import {
  loadRoutes,
  routeSettings,
  onRoutesChanged
} from '../../transport/connection/route-settings'
import {
  openHostDirect,
  startMobileEndpointLifecycle
} from '../../transport/connection/mobile-endpoint-lifecycle'
import { directPathForEndpoint } from '../../transport/relay/mobile-direct-endpoint-probe'
import { parkForDownload } from '../../transport/connection/host-logical-client'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { DownloadRecord } from './download-file'
import { verifyDownloadHost } from './download-state'

export async function backgroundClient(
  record: DownloadRecord,
  signal: AbortSignal,
  existing: RpcClient | null,
  stop: () => void
) {
  const [catalog, token] = await Promise.all([
    loadHostCatalog(),
    readHostDeviceToken(record.hostId),
    loadRoutes()
  ])
  signal.throwIfAborted()
  const entry = catalog.find((host) => host.id === record.hostId)
  const host = entry?.profile
  const prefs = routeSettings()
  if (
    !host ||
    !prefs ||
    !verifyDownloadHost(
      record.peer,
      pairedPeerFingerprint(host.publicKeyB64),
      token,
      host.deviceToken
    )
  ) {
    return null
  }
  const direct = prefs.direct && !skipsDirectEndpoint(host)
  if (!direct && !(prefs.relay && host.relay)) {
    return null
  }
  if (existing) {
    parkForDownload(existing)
  }
  const silent = () => {}
  const client = createStableLogicalRpcClient(
    direct ? openHostDirect(host, host.endpoint, silent, signal) : createUndialableDirectClient(),
    directPathForEndpoint(host.endpoint)
  )
  const off = onRoutesChanged(stop)
  const unwatch = onHostDeviceKeyMutated((id) => {
    if (id === host.id) {
      stop()
    }
  })
  const owner =
    prefs.relay && host.relay
      ? startMobileEndpointLifecycle(client, host, silent, prefs.direct, signal)
      : null
  let closed = false
  const close = () => {
    if (closed) {
      return
    }
    closed = true
    off()
    unwatch()
    owner?.stop()
    client.close()
  }
  signal.addEventListener('abort', close, { once: true })
  return {
    client,
    close: () => {
      signal.removeEventListener('abort', close)
      close()
    }
  }
}
