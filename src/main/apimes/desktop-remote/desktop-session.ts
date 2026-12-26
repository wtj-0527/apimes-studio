import { readPreferences, routePlan, RouteChanges } from './desktop-routes'
import { unavailableDesktop } from './desktop-links'
import type { DesktopApi, Grant } from './desktop-api'
import { DesktopControl } from './desktop-control'
import { desktopOpener } from './desktop-client'
import { hostGrants, serveDesktop } from './desktop-host'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import { removeEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { DesktopRoute, DesktopPairing } from '../../../shared/apimes/desktop-remote'
import { FirstConnection, nextHold } from './first-connection'

export class DesktopSession {
  protected changes = new RouteChanges()
  protected get preferences() {
    return readPreferences(this.api.local.routes)
  }
  protected first = new Map<string, FirstConnection>()
  protected startFirst(g: Grant) {
    const id = g.grantId
    this.first.set(
      id,
      new FirstConnection(
        () => {
          this.first.delete(id)
          this.controls.get(id)?.close()
        },
        () => this.api.current()
      )
    )
  }
  protected holds = new Map<
    string,
    { until: number; count: number; error?: DesktopControl['failure'] }
  >()
  protected routes = new Map<string, DesktopRoute>()
  protected controls = new Map<string, DesktopControl>()
  protected polling = false
  protected suspended = false
  protected stopped = false
  constructor(
    readonly api: DesktopApi,
    protected server: OrcaRuntimeRpcServer,
    private checkNetwork?: () => void
  ) {
    for (const g of api.local.grants.filter((g) => g.pending)) {
      api.local.revocations.push({ claimId: g.grantId })
      void this.forget(g).catch(() => this.suspend())
    }
    if (api.local.inviteId) {
      void this.cancelInvite().catch(() => this.suspend())
    }
    this.poll()
  }
  private available(g: Grant) {
    return (this.holds.get(g.grantId)?.until ?? 0) <= performance.now()
  }
  pairing(environmentId: string) {
    return this.api.local.grants.some(
      (g) => g.environmentId === environmentId && this.first.has(g.grantId)
    )
  }
  retry(environmentId: string) {
    const grant = this.api.local.grants.find((g) => g.environmentId === environmentId)
    const hold = grant && this.holds.get(grant.grantId)
    if (hold?.error) {
      hold.until = 0
    }
  }
  private offline(g: Grant) {
    this.holds.set(g.grantId, nextHold(this.holds.get(g.grantId)?.count ?? 0))
  }
  private connected(id: string, route: DesktopRoute) {
    this.holds.delete(id)
    this.first.get(id)?.finish()
    this.first.delete(id)
    this.changes.connected(id, route, this.preferences)
    this.routes.set(id, route)
  }
  protected track(g: Grant, control: DesktopControl) {
    this.controls.get(g.grantId)?.close()
    this.controls.set(g.grantId, control)
    control.signal.addEventListener(
      'abort',
      () => {
        if (control.failure) {
          this.holds.set(g.grantId, {
            // A manual device retry needs the host inside the 15s incoming lease window.
            until: performance.now() + (g.environmentId ? 60_000 : 5_000),
            count: 0,
            error: control.failure
          })
        }
        this.controls.delete(g.grantId)
        this.routes.delete(g.grantId)
        this.changes.clear(g.grantId)
      },
      { once: true }
    )
  }
  connect = (id: string, key: string, caps: readonly string[]) => {
    const g = this.api.local.grants.find(
      (g) => g.environmentId === id && g.hostPublicKeyB64 === key
    )
    if (!g || this.stopped || this.suspended || !this.api.current()) {
      return
    }
    if (!this.available(g)) {
      const reason = this.holds.get(g.grantId)?.error
      return unavailableDesktop(reason ?? 'peer_offline')
    }
    const plan = this.changes.plan(g.grantId, this.preferences)
    if (!plan.length) {
      return unavailableDesktop('No available routes')
    }
    const first = this.first.get(g.grantId)
    const control = new DesktopControl(
      this.api,
      g,
      undefined,
      () => {
        if (first) {
          first.error = 'revoked'
        }
        void this.forget(g).catch(() => this.suspend())
      },
      () => this.offline(g),
      first
    )
    this.track(g, control)
    control.preferredRoutes = routePlan(this.preferences, false)
    control.directResult = (ok) => this.changes.directResult(g.grantId, ok)
    return desktopOpener(control, caps, plan, (r) => this.connected(g.grantId, r))
  }
  protected invalidate() {}
  protected pollInvite() {}
  suspend = (sleep = false) => {
    this.invalidate()
    this.suspended = true
    this.first.forEach((attempt) => attempt.stop())
    this.controls.forEach((c) => c.suspend(sleep))
  }
  networkChanged() {
    for (const hold of this.holds.values()) {
      if (!hold.error) {
        hold.until = 0
      }
    }
    this.controls.forEach((control) => control.retryNow())
    this.checkIncoming()
  }
  resume = () => {
    this.controls.forEach((c) => c.wake())
    this.suspended = false
  }
  stop() {
    this.stopped = true
    this.suspend()
  }
  protected async forget(g: Grant) {
    const local = this.api.local
    this.controls.get(g.grantId)?.close()
    this.holds.delete(g.grantId)
    local.grants = local.grants.filter((row) => row !== g)
    await this.api.save()
    if (g.environmentId) {
      try {
        await removeEnvironment(getRuntimeEnvironmentRegistryRoot(), g.environmentId)
      } catch {
        return
      }
      publishRuntimeEnvironmentCatalogChanged()
    }
  }
  removed(id: string) {
    const g = this.api.local.grants.find((g) => g.environmentId === id)
    if (!g) {
      return
    }
    this.api.local.revocations.push({ claimId: g.grantId })
    void this.forget(g)
      .then(() => this.drain())
      .catch(() => this.suspend())
  }
  protected async cancelInvite() {
    const local = this.api.local
    if (local.inviteId) {
      local.revocations.push({ inviteId: local.inviteId })
      delete local.inviteId
      await this.api.save()
    }
  }
  private draining = new Set<object>()
  protected drain() {
    for (const r of this.api.local.revocations) {
      if (this.draining.has(r)) {
        continue
      }
      this.draining.add(r)
      void this.revokeOne(r)
        .catch(() => {})
        .finally(() => this.draining.delete(r))
    }
  }
  private async revokeOne(r: { claimId?: string; inviteId?: string }) {
    const { revocations } = this.api.local
    try {
      try {
        await this.api.call('revoke', r)
      } catch (e) {
        if (!r.inviteId || !(e instanceof Error) || e.message !== 'conflict') {
          throw e
        }
        const state = await this.api.call<DesktopPairing>('status', { inviteId: r.inviteId })
        if (
          state.inviteId !== r.inviteId ||
          !state.claimId ||
          state.hostKey !== this.api.publicKey
        ) {
          throw e
        }
        r.claimId = state.claimId
        delete r.inviteId
        const grant = this.api.local.grants.find((g) => g.grantId === r.claimId)
        await (grant ? this.forget(grant) : this.api.save())
        await this.api.call('revoke', r)
      }
    } catch (e) {
      if (
        !(e instanceof Error) ||
        !['forbidden', 'revoked', 'expired', 'invite_invalid'].includes(e.message)
      ) {
        throw e
      }
    }
    const i = revocations.indexOf(r)
    if (i !== -1) {
      revocations.splice(i, 1)
      await this.api.save()
    }
  }
  protected poll = () => {
    if (this.stopped) {
      return
    }
    if (!this.suspended && this.api.current()) {
      this.drain()
      this.pollInvite()
      this.checkNetwork?.()
    }
    this.checkIncoming()
    setTimeout(this.poll, 2000).unref()
  }
  protected checkIncoming() {
    if (!this.polling && !this.stopped && !this.suspended && this.api.current()) {
      this.polling = true
      void this.incoming()
        .catch(() => {})
        .finally(() => {
          this.polling = false
        })
    }
  }
  protected async incoming() {
    const key = this.server.getE2EEKeypair()
    if (!key) {
      return
    }
    const hosts = hostGrants(this.api, key.publicKeyB64)
    if (!hosts.some((g) => this.available(g)) || hosts.some((g) => this.controls.has(g.grantId))) {
      return
    }
    const { grantIds } = await this.api.call<{ grantIds: string[] }>('incoming', {
      hostId: hosts[0]!.hostId
    })
    if (this.stopped || this.suspended) {
      return
    }
    for (const id of grantIds) {
      const g = hosts.find((g) => g.grantId === id)
      if (!g || !this.available(g) || !this.api.local.grants.includes(g)) {
        continue
      }
      const control = new DesktopControl(
        this.api,
        g,
        key,
        () => void this.forget(g).catch(() => this.suspend()),
        () => this.offline(g)
      )
      this.track(g, control)
      void serveDesktop(control, this.server, (r) => this.connected(id, r), this.api).catch(
        control.close
      )
      break
    }
  }
}
