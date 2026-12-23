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
let uninstall: (() => void) | undefined
export function installDesktopRemote(server: OrcaRuntimeRpcServer, root: string) {
  uninstall?.()
  let service: DesktopService | undefined
  let opening: Promise<void> | undefined
  let disposed = false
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
  desktopLinks.open = (...args) => service?.connect(...args)
  desktopLinks.remove = (id) => service?.removed(id)
  const stop = onTeamCapabilitiesInvalidated(refresh)
  let locked = false
  const sleep = () => service?.suspend()
  const wake = () => {
    refresh()
    if (!locked) {
      service?.resume()
    }
  }
  const lock = () => {
    locked = true
    service?.lock()
  }
  const unlock = () => {
    locked = false
    wake()
  }
  powerMonitor.on('lock-screen', lock)
  powerMonitor.on('unlock-screen', unlock)
  powerMonitor.on('suspend', sleep)
  powerMonitor.on('resume', wake)
  ipcMain.handle(
    'desktopRemote:command',
    async (event, cmd: DesktopCommand): Promise<DesktopView> => {
      if (
        !isFullTrustRendererSender(event.sender) ||
        event.senderFrame !== event.sender.mainFrame ||
        locked ||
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
  uninstall = () => {
    disposed = true
    service?.stop()
    stop()
    powerMonitor.off('lock-screen', lock)
    powerMonitor.off('unlock-screen', unlock)
    powerMonitor.off('suspend', sleep)
    powerMonitor.off('resume', wake)
    ipcMain.removeHandler('desktopRemote:command')
  }
  app.once('before-quit', uninstall)
  refresh()
}
