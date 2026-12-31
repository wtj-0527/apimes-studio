import { onProxySessionReadinessChanged } from '../../network/proxy-session-readiness-listeners'
import {
  invalidateSystemProxyLookupCache,
  safeDefaultProxySession
} from '../../network/system-proxy-lookup-cache'
import { app, ipcMain, powerMonitor } from 'electron'
import { recordDesktopLink } from '../../observability/desktop-link-history'
import { announceComputer } from './computer-connected-notice'
import { NetworkWatch } from './desktop-network-watch'
import { runWithFreshOrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-refresh'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { DesktopKeyProof } from './desktop-key-proof'
import { DesktopApi, enabled } from './desktop-api'
import { desktopLinks } from './desktop-links'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  getActiveOrcaSessionAccount,
  getActiveOrcaSessionProfile,
  onTeamCapabilitiesInvalidated
} from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { isFullTrustRendererSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { DesktopCommand, DesktopView } from '../../../shared/apimes/desktop-remote'
import { DesktopService, errors } from './desktop-pairing'
type DesktopRemoteOptions = {
  /** The user's switch for computers of the account connecting without a code. */
  allowsDirect?: () => boolean
  /** The APIMes key this computer signed in with, if it did. */
  apimesKey?: () => string | null
}
export function installDesktopRemote(
  server: OrcaRuntimeRpcServer,
  root: string,
  { allowsDirect, apimesKey }: DesktopRemoteOptions = {}
) {
  desktopLinks.shutdown?.()
  let service: DesktopService | undefined
  let opening: Promise<void> | undefined
  let disposed = false
  let sleeping = false
  function retryLinks() {
    for (const grant of service?.api.local.grants ?? []) {
      if (grant.environmentId) {
        desktopLinks.retryScheduled?.(grant.environmentId)
      }
    }
  }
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
            let nextCheck = performance.now() + 10000
            service = new DesktopService(api, server, () => {
              checkAddresses()
              if (performance.now() >= nextCheck) {
                nextCheck = performance.now() + 10000
                checkProxy()
              }
            })
            service.announce = announceComputer
            service.proof = new DesktopKeyProof({
              api,
              origin: config.config.apiBaseUrl,
              account: async (operation) => {
                const profile = getActiveOrcaSessionProfile(root)
                return profile && api.current()
                  ? await runWithFreshOrcaCloudSession(
                      config.config,
                      { profile },
                      root,
                      (session) => operation(session.accessToken, config.config.apiBaseUrl, session)
                    )
                  : { status: 'reconnect-required' }
              },
              apimesKey: () => apimesKey?.() ?? null,
              fetchImpl: mainSessionFetch
            })
            service.computers.prepare()
            desktopLinks.readyChanged?.()
            if (sleeping) {
              service.suspend()
            } else {
              retryLinks()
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
  desktopLinks.open = (...args) => {
    if (!service) {
      void refresh()
    }
    return service?.connect(...args)
  }
  desktopLinks.ungranted = (...args) => service?.ungranted(...args) ?? false
  desktopLinks.allowsDirect = allowsDirect
  desktopLinks.deviceKey = () => (service?.api.current() ? service.api.publicKey : undefined)
  desktopLinks.answerComputer = async (ask) => {
    await refresh()
    return service ? service.answerComputer(ask) : 'later'
  }
  desktopLinks.remove = (id) => service?.removed(id)
  // Without the service there is no choice to read, and a guest's account never has one.
  desktopLinks.allowsPeer = () => !opening && (service?.allowsPeer ?? true)
  const stop = onTeamCapabilitiesInvalidated(() => {
    service?.loginChanged()
    // A new sign-in's ticket has to be used within minutes.
    service?.computers.prepare()
    void refresh()
  })
  function recover(moved = false) {
    invalidateSystemProxyLookupCache()
    if (!service || sleeping || disposed) {
      return
    }
    service.networkChanged(moved)
    retryLinks()
  }
  desktopLinks.networkChanged = () => recover()
  const unsubscribe = onProxySessionReadinessChanged(() => queueMicrotask(() => recover()))
  const network = new NetworkWatch()
  const checkAddresses = () => {
    if (sleeping || !service?.api.local.grants.some((grant) => !grant.pending)) {
      return
    }
    const change = network.check()
    if (change) {
      recordDesktopLink('network-changed')
      if (change !== 'offline') {
        recover(change === 'moved')
      }
    }
  }
  let previous: string | undefined
  let checking = false
  const checkProxy = () => {
    if (
      !service?.api.local.grants.some((grant) => !grant.pending) ||
      checking ||
      sleeping ||
      disposed
    ) {
      return
    }
    const proxy = safeDefaultProxySession()
    if (!proxy) {
      return
    }
    checking = true
    const owner = service
    const { apiBaseUrl, relayDirectorUrl } = service.api.config
    void Promise.all([apiBaseUrl, relayDirectorUrl].map(async (url) => proxy.resolveProxy(url)))
      .then((routes) => {
        if (owner !== service || disposed) {
          return
        }
        const current = JSON.stringify(routes)
        if (previous !== undefined && previous !== current) {
          recordDesktopLink('proxy-changed')
          recover(true)
        }
        previous = current
      })
      .catch(() => {})
      .finally(() => {
        checking = false
      })
  }
  desktopLinks.checkProxy = checkProxy
  const sleep = () => {
    sleeping = true
    service?.suspend(true)
  }
  const wake = () => {
    recordDesktopLink('computer-woke')
    sleeping = false
    void refresh().then(() => {
      if (!sleeping) {
        service?.resume()
        recover()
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
    delete desktopLinks.ungranted
    delete desktopLinks.remove
    delete desktopLinks.allowsDirect
    delete desktopLinks.deviceKey
    delete desktopLinks.answerComputer
    delete desktopLinks.allowsPeer
    unsubscribe()
    delete desktopLinks.checkProxy
    delete desktopLinks.networkChanged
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
