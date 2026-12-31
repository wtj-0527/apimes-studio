import { readPreferences, routePlan, RouteChanges } from './desktop-routes'
import { unavailableDesktop } from './desktop-links'
import type { DesktopApi, Grant } from './desktop-api'
import { DesktopControl } from './desktop-control'
import { desktopOpener } from './desktop-client'
import { serveDesktop } from './desktop-host'
import type { E2EEKeypair } from '../../runtime/rpc/server/pairing/e2ee-keypair'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { DesktopPairing, DesktopRoute } from '../../../shared/apimes/desktop-remote'
import { FirstConnection, nextHold } from './first-connection'
import { findGrant, removeSavedComputer, restoreSavedPairing } from './desktop-saved-computer'
import { DesktopIncoming } from './desktop-incoming'
import { DesktopRevocations } from './desktop-revocations'
import { LoginHold } from './desktop-login'

export class DesktopSession {
  /** Tells the user that a computer connected directly. */
  announce?: (g: Grant) => void
  /** Computers the user was told of, by key, so a notice still works once they left. */
  protected announced = new Map<string, Grant>()
  protected changes = new RouteChanges()
  protected get preferences() {
    return readPreferences(this.api.local.routes)
  }
  get allowsPeer() {
    return this.preferences.peer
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
          this.undoRepair(g)
        },
        () => this.api.current()
      )
    )
  }
  /** Whether each undone re-pair got its access link back. */
  protected undone = new Map<string, Promise<boolean>>()
  /** Grants being given up. They keep their link even if they connect meanwhile. */
  private restoring = new WeakMap<Grant, Promise<boolean>>()
  /** One at a time per grant: a refusal and the end of the first connection can both ask. */
  private restore(g: Grant, link: NonNullable<Grant['replacedLink']>) {
    const earlier = this.restoring.get(g) ?? Promise.resolve(false)
    const restored = earlier.then((done) => done || restoreSavedPairing(link, g.grantId))
    this.restoring.set(g, restored)
    return restored
  }
  /** The first connection did not work, so an access link it replaced comes back. */
  private undoRepair(g: Grant) {
    if (!g.replacedLink) {
      return
    }
    if (this.api.local.grants.includes(g)) {
      this.api.local.revocations.push({ claimId: g.grantId })
    }
    const undo = this.forget(g)
      .then((restored) => {
        this.drain()
        return restored
      })
      .catch(() => {
        // Only saving the grants can throw, after the link is back.
        this.suspend()
        return true
      })
    this.undone.set(g.grantId, undo)
  }
  protected revocations: DesktopRevocations
  protected drain = () => this.revocations.drain()
  protected holds = new Map<
    string,
    { until: number; count: number; error?: DesktopControl['failure'] }
  >()
  protected routes = new Map<string, DesktopRoute>()
  protected controls = new Map<string, DesktopControl>()
  private incoming: DesktopIncoming
  protected suspended = false
  protected stopped = false
  constructor(
    readonly api: DesktopApi,
    protected server: OrcaRuntimeRpcServer,
    private checkNetwork?: () => void
  ) {
    api.accepted = this.login.accepted
    this.revocations = new DesktopRevocations(api, (g) => this.forget(g), this.login)
    this.incoming = new DesktopIncoming({
      api,
      server,
      login: this.login,
      ready: () => this.ready,
      available: (g) => this.available(g),
      connected: (g) => this.controls.has(g.grantId),
      serve: (g, key) => this.serve(g, key)
    })
    for (const g of api.local.grants.filter((g) => g.pending || g.replacedLink)) {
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
    const g = this.api.local.grants.find((g) => g.grantId === id)
    if (g?.replacedLink && !this.restoring.has(g)) {
      delete g.replacedLink
      this.endReplaced(g)
      void this.api.save().catch(() => {})
    }
    if (g?.announce) {
      delete g.announce
      this.announced.set(g.deviceKey, g)
      void this.api.save().catch(() => {})
      this.announce?.(g)
    }
    this.changes.connected(id, route, this.preferences)
    this.routes.set(id, route)
  }
  /** Gives up the grants kept in case `g` never connected. */
  private endReplaced(g: Grant) {
    const { replacedGrants = [] } = g
    delete g.replacedGrants
    this.api.local.revocations.push(...replacedGrants.map((row) => ({ claimId: row.grantId })))
    this.drain()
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
  private get ready() {
    return !this.stopped && !this.suspended && this.api.current()
  }
  ungranted(id: string, key: string) {
    return this.ready && !findGrant(this.api.local.grants, id, key)
  }
  connect = (id: string, key: string, caps: readonly string[]) => {
    const g = findGrant(this.api.local.grants, id, key)
    if (!g || !this.ready) {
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
        void this.accessEnded(g).catch(() => this.suspend())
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
  networkChanged(moved = false) {
    for (const hold of this.holds.values()) {
      if (!hold.error) {
        hold.until = 0
      }
    }
    this.controls.forEach((control) => {
      control.retryNow()
      if (moved) {
        control.probeNetwork()
      }
    })
    this.checkIncoming()
  }
  resume = () => {
    this.login.clear()
    this.controls.forEach((c) => c.wake())
    this.suspended = false
    if (this.api.current()) {
      this.drain()
    }
  }
  stop() {
    this.stopped = true
    this.suspend()
  }
  /** The other computer removed this one, or one of the two only signed in again. After a sign-in the
   *  saved computer stays, with what the user has on it, for the next connection to go on with. */
  private async accessEnded(g: Grant) {
    const state = await this.api.call<DesktopPairing>('status', { claimId: g.grantId }).then(
      (p) => p.state,
      (error: unknown) => (error instanceof Error ? error.message : undefined)
    )
    await this.forget(g, state === 'approved' || state === 'forbidden')
  }
  /** False when the replaced access link could not be put back. The grant then stays, to try again. */
  protected async forget(g: Grant, keepsComputer = false) {
    const local = this.api.local
    const link = g.replacedLink
    // A re-pair keeps the computer and replaces its grant, so a late refusal must not remove it.
    const current = local.grants.includes(g)
    this.controls.get(g.grantId)?.close()
    this.holds.delete(g.grantId)
    if (current && link && !(await this.restore(g, link))) {
      return false
    }
    const back = current && link ? (g.replacedGrants ?? []) : []
    local.grants = [...local.grants.filter((row) => row !== g), ...back]
    await this.api.save()
    if (current && g.environmentId && !link && !keepsComputer) {
      await removeSavedComputer(g.environmentId)
    }
    return true
  }
  removed(id: string) {
    const g = this.api.local.grants.find((g) => g.environmentId === id)
    if (!g) {
      return
    }
    delete g.replacedLink
    this.endReplaced(g)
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
  protected poll = () => {
    if (this.stopped) {
      return
    }
    if (!this.suspended && this.api.current()) {
      if (!this.login.active) {
        this.drain()
      }
      this.pollInvite()
      this.checkNetwork?.()
    }
    this.checkIncoming()
    setTimeout(this.poll, 2000).unref()
  }
  private login = new LoginHold(() => {
    if (!this.suspended) {
      this.drain()
      this.checkIncoming()
    }
  })
  /** The saved login changed, by a refresh or a new sign-in. */
  loginChanged = () => this.login.changed()
  protected checkIncoming = () => this.incoming.check()
  private serve(g: Grant, key: E2EEKeypair) {
    const control = new DesktopControl(
      this.api,
      g,
      key,
      () => void this.forget(g).catch(() => this.suspend()),
      () => this.offline(g)
    )
    this.track(g, control)
    const connected = (route: DesktopRoute) => this.connected(g.grantId, route)
    void serveDesktop(control, this.server, connected, this.api).catch(control.close)
  }
}
