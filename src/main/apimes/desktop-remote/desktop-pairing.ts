import { desktopRoutes } from '../../../shared/apimes/desktop-remote'
import { DesktopMeasurement } from './desktop-measurement'
import { DesktopInvitations, matchesGrant, sameClaim } from './desktop-invitations'
import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { randomUUID } from 'node:crypto'
import type { Grant } from './desktop-api'
import { registerHost, savedComputer } from './desktop-saved-computer'
import { removeEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import type {
  DesktopCommand,
  DesktopView,
  DesktopPairing
} from '../../../shared/apimes/desktop-remote'

export const errors = new Set([
  'desktop_account_limit',
  'duplicate',
  'different_computer',
  'invalid_token',
  'account_inactive',
  'studio_plan_required',
  'relay_daily_limit',
  'desktop_disabled',
  'invalid_proof',
  'forbidden',
  'invite_invalid',
  'conflict',
  'expired',
  'revoked',
  'rate_limited',
  'peer_offline',
  'storage'
])
export class DesktopService extends DesktopInvitations {
  private joining = false
  private claims = new Map<string, DesktopPairing>()
  private repairs = new Map<string, string>()
  protected override invalidate() {
    for (const claimId of this.claims.keys()) {
      this.api.local.revocations.push({ claimId })
    }
    if (this.claims.size) {
      void this.api.save().catch(() => {})
    }
    this.claims.clear()
    this.repairs.clear()
    super.invalidate()
  }
  private async saveGrant(p: DesktopPairing) {
    const { grantId, hostId, deviceKey, hostPublicKeyB64, hostKey, deviceId } = p
    const g: Grant = {
      grantId,
      hostId,
      deviceKey,
      hostPublicKeyB64,
      hostKey,
      deviceId,
      name: p.hostName
    }
    const epoch = this.epoch
    const saved = await savedComputer(hostPublicKeyB64, this.repairs.get(grantId))
    await registerHost(g, saved)
    if (this.epoch !== epoch || !this.api.current() || !this.claims.has(grantId)) {
      // A re-paired computer still opens with its earlier grant.
      if (g.environmentId && !saved) {
        await removeEnvironment(getRuntimeEnvironmentRegistryRoot(), g.environmentId)
      }
      throw new Error('forbidden')
    }
    await this.replaceGrants(g)
    if (this.epoch !== epoch || !this.api.current() || !this.claims.has(grantId)) {
      throw new Error('forbidden')
    }
    this.startFirst(g)
    publishRuntimeEnvironmentCatalogChanged()
    return { environmentId: g.environmentId, ...(saved ? { repaired: true as const } : {}) }
  }
  /** Saves the new grant in place of any the computer had, and revokes those. */
  private async replaceGrants(g: Grant) {
    const { local } = this.api
    const replaced = local.grants.filter((row) => row.environmentId === g.environmentId)
    const revoked: typeof local.revocations = replaced.map((row) => ({ claimId: row.grantId }))
    local.grants = [...local.grants.filter((row) => !replaced.includes(row)), g]
    local.revocations.push(...revoked)
    try {
      await this.api.save()
    } catch (error) {
      local.grants = [...local.grants.filter((row) => row !== g), ...replaced]
      local.revocations = local.revocations.filter((row) => !revoked.includes(row))
      throw error
    }
    for (const row of replaced) {
      this.controls.get(row.grantId)?.close()
      this.holds.delete(row.grantId)
    }
    this.drain()
  }
  private measurement = new DesktopMeasurement()
  async command(cmd: DesktopCommand): Promise<DesktopView> {
    const api = this.api,
      local = api.local
    const result: DesktopView = { enabled: true }
    if (cmd.action === 'list') {
      result.preferences = this.preferences
      result.trial = getActiveCloudCapabilities()?.desktopTrial
      result.account = api.userId
      result.devices = local.grants
        .filter((g) => !g.pending)
        .map((g) => ({
          id: g.grantId,
          name: g.name,
          machineName: g.reportedName,
          lastConnectedAt: g.lastConnectedAt,
          online:
            !g.environmentId &&
            Boolean(
              this.controls.get(g.grantId)?.live() &&
              this.server.getMobileSocketWiring()?.hasAuthenticatedSocket(`desktop:${g.grantId}`)
            ),
          environmentId: g.environmentId,
          error: this.holds.get(g.grantId)?.error,
          offerReconnect: this.changes.offered(g.grantId),
          connecting:
            !!g.environmentId &&
            (this.changes.pending(g.grantId) ||
              (this.controls.has(g.grantId) && !this.routes.has(g.grantId))),
          route: this.routes.get(g.grantId)
        }))
      return result
    }
    if (this.stopped || this.suspended || !api.current()) {
      throw new Error('forbidden')
    }
    if (cmd.action === 'retryPath') {
      const grant = local.grants.find(
        (g) => g.environmentId === cmd.environmentId && !!g.environmentId
      )
      if (grant) {
        this.controls.get(grant.grantId)?.retryNow()
      }
      return result
    }
    if (cmd.action === 'setRoute' || cmd.action === 'reconnect') {
      const previous = this.preferences
      const next = { ...previous }
      if (cmd.action === 'setRoute') {
        if (!desktopRoutes.includes(cmd.route) || typeof cmd.allowed !== 'boolean') {
          throw new Error('forbidden')
        }
        next[cmd.route] = cmd.allowed
        local.routes = next
        if (!cmd.allowed) {
          this.measurement.disable(cmd.route)
        }
      }
      result.reconnect = []
      for (const g of local.grants) {
        if (!g.environmentId || g.pending) {
          continue
        }
        const id = g.grantId
        const restart =
          cmd.action === 'reconnect'
            ? cmd.id === id && this.changes.reconnect(id)
            : this.changes.update(id, this.routes.get(id), previous, next)
        const link = this.controls.get(id)
        const routes = desktopRoutes.filter((route) => next[route])
        if (link?.migrate && routes.length) {
          if (cmd.action === 'setRoute' || restart) {
            link.migrate(routes, restart)
          }
          continue
        }
        if (!restart) {
          continue
        }
        this.controls.get(id)?.close()
        if (desktopRoutes.some((route) => next[route])) {
          this.holds.delete(id)
          result.reconnect.push(g.environmentId)
        }
      }
      if (cmd.action === 'setRoute') {
        try {
          await api.save()
        } catch {
          result.error = 'storage'
        }
      }
      return result
    }
    if (cmd.action === 'cancelMeasure') {
      this.measurement.cancel(cmd.token)
      return result
    }
    if (cmd.action === 'measure') {
      if (!this.preferences[cmd.route] || !this.controls.get(cmd.id)?.grant.environmentId) {
        return { ...result, probe: 'failed' }
      }
      result.probe = await this.measurement.run(this.controls.get(cmd.id), cmd.route, cmd.token)
      return result
    }
    if (cmd.action === 'finishFirst') {
      const attempt = this.first.get(cmd.id)
      const reason = this.holds.get(cmd.id)?.error ?? attempt?.error
      attempt?.stop()
      if (reason && errors.has(reason)) {
        result.error = reason
      }
      return result
    }
    if (cmd.action === 'create') {
      result.invite = await this.offer()
      return result
    }
    if (cmd.action === 'revoke') {
      this.claims.delete(cmd.id)
      this.repairs.delete(cmd.id)
      const g = local.grants.find((g) => g.grantId === cmd.id)
      local.revocations.push({ claimId: cmd.id })
      if (g && !g.environmentId && local.inviteId) {
        local.revocations.push({ inviteId: local.inviteId })
        delete local.inviteId
      }
      await (g ? this.forget(g) : api.save())
      this.drain()
      return result
    }
    if (this.joining) {
      throw new Error('conflict')
    }
    this.joining = true
    const epoch = this.epoch
    try {
      let p: DesktopPairing
      if (cmd.action === 'claim') {
        const operation = randomUUID()
        try {
          p = await api.call<DesktopPairing>(
            'claim',
            { code: cmd.code, name: await this.server.publishedComputerName() },
            operation
          )
        } catch (e) {
          if (e instanceof Error && errors.has(e.message)) {
            throw e
          }
          p = await api.call<DesktopPairing>('status', { claimOperationId: operation })
        }
      } else if (cmd.action === 'status') {
        const previous = this.claims.get(cmd.id)
        if (!previous) {
          throw new Error('expired')
        }
        p = await api.call<DesktopPairing>('status', { claimId: cmd.id })
        if (!this.claims.has(cmd.id) || !sameClaim(previous, p)) {
          throw new Error('invalid_proof')
        }
      } else {
        throw new Error('forbidden')
      }
      if (this.epoch !== epoch || !api.current()) {
        throw new Error('forbidden')
      }
      result.state = p.state
      if (p.state === 'pending' || p.state === 'approved') {
        if (
          p.deviceKey !== api.publicKey ||
          !matchesGrant(p) ||
          p.revision !== (p.state === 'approved' ? 1 : 0)
        ) {
          throw new Error('invalid_proof')
        }
        this.claims.set(p.claimId, p)
        if (cmd.action === 'claim' && cmd.environmentId) {
          this.repairs.set(p.claimId, cmd.environmentId)
        }
        if (p.state === 'pending') {
          result.claim = { id: p.claimId }
          return result
        }
        try {
          Object.assign(result, await this.saveGrant(p))
          result.claim = { id: p.claimId }
        } catch (e) {
          await this.command({ action: 'revoke', id: p.claimId })
          throw e
        }
      }
      this.claims.delete(p.claimId)
      this.repairs.delete(p.claimId)
      return result
    } finally {
      this.joining = false
    }
  }
}
