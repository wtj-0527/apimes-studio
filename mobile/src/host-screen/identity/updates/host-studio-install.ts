import type { RemoteServerUpdaterSnapshot } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import {
  downloadRemoteServerUpdate,
  installRemoteServerUpdate
} from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-stages'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import {
  readHostOrcaUpdateState as read,
  refreshHostOrcaRestartImpact,
  runStudioInstall,
  type HostOrcaUpdate
} from './host-orca-update'
import {
  connectedClient,
  hostOrcaUpdateTarget,
  STATUS_READ_TIMEOUT_MS
} from './host-orca-update-transport'
import { PHONE_UPDATE_TIMING, startEntry } from './host-orca-update-entry'
import { restartImpactShown } from './host-orca-restart-impact'

export async function updateHostStudio(
  connections: RpcClientContextValue,
  hostId: string,
  name: string,
  shown: HostOrcaUpdate,
  active: () => boolean
): Promise<void> {
  const offer = shown.snapshot
  const accepted = shown.impact
  if (
    !offer ||
    offer.status.state !== 'available' ||
    accepted?.state !== 'ready' ||
    shown !== read(hostId) ||
    shown.entry ||
    hostOrcaUpdateTarget(hostId).server
  ) {
    return
  }
  const version = offer.status.version
  const start = startEntry(hostId, name, offer)
  await runStudioInstall(connections, hostId, async (transport, progress, alive, publish) => {
    let unsubscribe: (() => void) | undefined
    try {
      const client = connectedClient(connections, hostId)
      let connected = client.getState() === 'connected'
      unsubscribe = client.onStateChange((state) => {
        if (state !== 'connected') {
          connected = false
        }
      })
      const valid = (snapshot: RemoteServerUpdaterSnapshot) => {
        const { status, support } = snapshot
        return (
          active() &&
          connected &&
          alive() &&
          client === connectedClient(connections, hostId) &&
          client.getState() === 'connected' &&
          snapshot.runtimeId === offer.runtimeId &&
          snapshot.appVersion === offer.appVersion &&
          support.automatic &&
          support.reason === 'available' &&
          snapshot.pinnedVersionSupported &&
          (!snapshot.pinnedVersion || snapshot.pinnedVersion === version) &&
          !status.automaticDownload &&
          !status.requiredByTeam &&
          (status.state === 'available'
            ? !status.externallyManaged
            : status.state === 'downloading' ||
              (status.state === 'downloaded' && !status.installing)) &&
          'version' in status &&
          status.version === version
        )
      }
      const fresh = await transport.getUpdaterStatus(hostId, STATUS_READ_TIMEOUT_MS)
      if (
        !valid(offer) ||
        !valid(fresh) ||
        fresh.status.state !== 'available' ||
        read(hostId).snapshot !== offer
      ) {
        publish(fresh)
        return null
      }
      let started = false
      const observe = (snapshot: RemoteServerUpdaterSnapshot) => {
        if (
          !valid(snapshot) ||
          (snapshot.status.state !== 'downloading' && snapshot.status.state !== 'downloaded')
        ) {
          connected = false
        }
        return snapshot
      }
      const downloaded = await downloadRemoteServerUpdate(
        start,
        {
          ...transport,
          download: async (id) => {
            const reply = await transport.download(id)
            started = true
            return observe(reply)
          },
          getUpdaterStatus: async (...args) => observe(await transport.getUpdaterStatus(...args))
        },
        progress,
        { from: fresh, timing: PHONE_UPDATE_TIMING }
      )
      if (downloaded.phase !== 'downloaded') {
        return downloaded
      }
      if (!alive()) {
        return downloaded
      }
      progress(downloaded)
      await refreshHostOrcaRestartImpact(connections, hostId)
      const now = read(hostId).impact
      if (
        !started ||
        !connected ||
        now?.state !== 'ready' ||
        !restartImpactShown(accepted, now) ||
        !now.impact.terminalPtyIds.every((id) => accepted.impact.terminalPtyIds.includes(id))
      ) {
        return downloaded
      }
      const final = await transport.getUpdaterStatus(hostId, STATUS_READ_TIMEOUT_MS)
      if (
        !valid(final) ||
        final.status.state !== 'downloaded' ||
        read(hostId).impact !== now ||
        read(hostId).entry !== downloaded
      ) {
        return downloaded
      }
      return await installRemoteServerUpdate(downloaded, transport, progress, {
        timing: PHONE_UPDATE_TIMING
      })
    } catch (error) {
      progress({
        ...start,
        phase: 'failed',
        error: transport.describeError?.(error) ?? String(error)
      })
      return null
    } finally {
      unsubscribe?.()
    }
  })
}
