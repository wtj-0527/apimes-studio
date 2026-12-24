import { app, ipcMain, powerMonitor } from 'electron'
import { DesktopApi, enabled } from './desktop-api'
import { desktopLinks } from './desktop-links'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  getActiveOrcaSessionAccount,
  onTeamCapabilitiesInvalidated
} from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { isFullTrustRendererSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { DesktopCommand, DesktopView } from '../../../shared/apimes/desktop-remote'
import { DesktopService, errors } from './desktop-pairing'
export function installDesktopRemote(server: OrcaRuntimeRpcServer, root: string) {
  desktopLinks.shutdown?.()
  let service: DesktopService | undefined
  let opening: Promise<void> | undefined
  let disposed = false
  let sleeping = false
  async function refresh() {
    if (service && !service.api.current()) {
      service.stop()
      service = undefined
    }
    const user = getActiveOrcaSessionAccount()
    if (opening) {
      return opening
    }
    if (!disposed && !service && user && enabled()) {
      const config = getOrcaCloudAuthConfig()
      if (!config.configured) {
        return
      }
      opening = (async () => {
        try {
          const api = await DesktopApi.open(config.config, root, user)
          if (!disposed && api.current()) {
            service = new DesktopService(api, server)
            if (sleeping) {
              service.suspend()
            }
          }
        } catch {
          service = undefined
        } finally {
          opening = undefined
        }
      })()
      return opening
    }
  }
  desktopLinks.pairing = (id) => service?.pairing(id) ?? false
  desktopLinks.retry = (id) => service?.retry(id)
  desktopLinks.open = (...args) => service?.connect(...args)
  desktopLinks.remove = (id) => service?.removed(id)
  const stop = onTeamCapabilitiesInvalidated(refresh)
  const sleep = () => {
    sleeping = true
    service?.suspend()
  }
  const wake = () => {
    sleeping = false
    void refresh().then(() => {
      if (!sleeping) {
        service?.resume()
      }
    })
  }
  powerMonitor.on('suspend', sleep)
  powerMonitor.on('resume', wake)
  ipcMain.handle(
    'desktopRemote:command',
    async (event, cmd: DesktopCommand): Promise<DesktopView> => {
      if (
        !isFullTrustRendererSender(event.sender) ||
        event.senderFrame !== event.sender.mainFrame ||
        !enabled()
      ) {
        return { enabled: false }
      }
      try {
        await refresh()
        if (!service) {
          throw new Error('storage')
        }
        return await service.command(cmd)
      } catch (e) {
        return {
          enabled: true,
          error: e instanceof Error && errors.has(e.message) ? e.message : 'relay_unavailable'
        }
      }
    }
  )
  const dispose = () => {
    app.off('will-quit', dispose)
    delete desktopLinks.pairing
    delete desktopLinks.retry
    delete desktopLinks.open
    delete desktopLinks.remove
    delete desktopLinks.shutdown
    disposed = true
    service?.stop()
    stop()
    powerMonitor.off('suspend', sleep)
    powerMonitor.off('resume', wake)
    ipcMain.removeHandler('desktopRemote:command')
  }
  desktopLinks.shutdown = dispose
  app.once('will-quit', dispose)
  refresh()
}
