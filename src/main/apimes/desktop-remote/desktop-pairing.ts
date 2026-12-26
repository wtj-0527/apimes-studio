import { desktopRoutes } from '../../../shared/apimes/desktop-remote'
import { DesktopMeasurement } from './desktop-measurement'
import { DesktopInvitations, matchesGrant } from './desktop-invitations'
import { RuntimeEnvironmentStoreError } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { randomUUID } from 'node:crypto'
import type { Grant } from './desktop-api'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import {
  addEnvironmentFromPairingCode,
  removeEnvironment
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type {
  DesktopCommand,
  DesktopView,
  DesktopPairing
} from '../../../shared/apimes/desktop-remote'

async function registerHost(g: Grant) {
  const id = randomUUID()
  try {
    const env = await addEnvironmentFromPairingCode(getRuntimeEnvironmentRegistryRoot(), {
      name: g.name,
      pairingCode: '',
      desktop: { id, grantId: g.grantId, hostPublicKeyB64: g.hostPublicKeyB64 }
    })
    g.environmentId = env.id
    g.name = env.name
  } catch (error) {
    const code =
      error instanceof RuntimeEnvironmentStoreError ? error.pairingFailure?.errorCode : undefined

    if (code?.startsWith('alreadyPaired')) {
      throw new Error('duplicate')
    }
    throw error
  }
}
export const errors = new Set([
  'desktop_account_limit',
  'duplicate',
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
  protected override invalidate() {
    for (const claimId of this.claims.keys()) {
      this.api.local.revocations.push({ claimId })
    }
    if (this.claims.size) {
      void this.api.save().catch(() => {})
    }
    this.claims.clear()
    super.invalidate()
  }
  private async saveGrant(p: DesktopPairing) {
    const { local } = this.api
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
    await registerHost(g)
    if (this.epoch !== epoch || !this.api.current() || !this.claims.has(grantId)) {
      if (g.environmentId) {
        await removeEnvironment(getRuntimeEnvironmentRegistryRoot(), g.environmentId)
      }
      throw new Error('forbidden')
    }
    local.grants.push(g)
    await this.api.save()
    if (this.epoch !== epoch || !this.api.current() || !this.claims.has(grantId)) {
      throw new Error('forbidden')
    }
    this.startFirst(g)
    publishRuntimeEnvironmentCatalogChanged()
    return g.environmentId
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
        if (
          !this.claims.has(cmd.id) ||
          previous.claimId !== p.claimId ||
          previous.inviteId !== p.inviteId ||
          previous.hostKey !== p.hostKey ||
          previous.hostPublicKeyB64 !== p.hostPublicKeyB64
        ) {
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
        if (p.state === 'pending') {
          result.claim = { id: p.claimId }
          return result
        }
        try {
          result.environmentId = await this.saveGrant(p)
          result.claim = { id: p.claimId }
        } catch (e) {
          await this.command({ action: 'revoke', id: p.claimId })
          throw e
        }
      }
      this.claims.delete(p.claimId)
      return result
    } finally {
      this.joining = false
    }
  }
}
