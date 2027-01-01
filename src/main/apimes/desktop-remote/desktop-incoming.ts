import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import type { DesktopApi, Grant } from './desktop-api'
import { hostGrants } from './desktop-host'
import type { LoginHold } from './desktop-login'

/** What asking needs from the session that answers the connections. */
type IncomingSession = {
  api: DesktopApi
  server: OrcaRuntimeRpcServer
  login: Pick<LoginHold, 'active' | 'refused'>
  ready: () => boolean
  available: (g: Grant) => boolean
  connected: (g: Grant) => boolean
  serve: (g: Grant, key: E2EEKeypair) => void
}

/** Asks the service whether another computer wants to connect to this one. */
export class DesktopIncoming {
  private polling = false
  constructor(private session: IncomingSession) {}
  check() {
    const { login, ready } = this.session
    if (this.polling || login.active || !ready()) {
      return
    }
    this.polling = true
    void this.ask()
      .catch((error) => login.refused(error))
      .finally(() => {
        this.polling = false
      })
  }
  private async ask() {
    const { api, server, available, connected, serve } = this.session
    const key = server.getE2EEKeypair()
    if (!key) {
      return
    }
    const hosts = hostGrants(api, key.publicKeyB64)
    if (!hosts.some(available) || hosts.some(connected)) {
      return
    }
    const { grantIds } = await api.call<{ grantIds: string[] }>('incoming', {
      hostId: hosts[0]!.hostId,
      relayChoice: 1
    })
    if (!this.session.ready()) {
      return
    }
    for (const id of grantIds) {
      const g = hosts.find((g) => g.grantId === id)
      if (g && available(g) && api.local.grants.includes(g)) {
        return serve(g, key)
      }
    }
  }
}
