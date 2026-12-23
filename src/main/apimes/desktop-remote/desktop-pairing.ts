import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { DesktopSession } from './desktop-session'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { digest, type Grant } from './desktop-api'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import { createEnvironmentFromPairingOffer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  readPersistedEnvironmentStore,
  writeEnvironmentStore
} from '../../../shared/remote-runtime/host-store/runtime-environment-store-file'
import { removeEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store-operations'
import {
  DESKTOP_ENDPOINT,
  type DesktopCommand,
  type DesktopView,
  type DesktopPairing,
  type DesktopInvite
} from '../../../shared/apimes/desktop-remote'

function registerHost(g: Grant) {
  const root = getRuntimeEnvironmentRegistryRoot()
  const store = readPersistedEnvironmentStore(root, { recoverBlankStore: true })
  if (
    store.environments.some(
      (e) => e.name === g.name || e.endpoints.some((p) => p.publicKeyB64 === g.hostPublicKeyB64)
    )
  ) {
    throw new Error('duplicate')
  }
  const id = randomUUID()
  const env = createEnvironmentFromPairingOffer({
    id,
    name: g.name,
    now: Date.now(),
    offer: {
      v: 2,
      scope: 'runtime',
      endpoint: DESKTOP_ENDPOINT + id,
      deviceToken: 'desktop-reference',
      publicKeyB64: g.hostPublicKeyB64,
      pairedDeviceId: `desktop:${g.grantId}`
    }
  })
  writeEnvironmentStore(root, { version: 1, environments: [...store.environments, env] })
  g.environmentId = id
}
export const errors = new Set([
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
export class DesktopService extends DesktopSession {
  private pending = new Map<string, DesktopPairing>()
  private busy = false
  lock() {
    this.suspend()
    this.pending.clear()
    this.cancelInvite()
    void this.drain().catch(() => {})
  }
  private async create() {
    const hostPublicKeyB64 = this.server.getE2EEPublicKey()
    if (!hostPublicKeyB64) {
      throw new Error('unavailable')
    }
    const invite = await this.api.call<DesktopInvite>('create', {
      name: hostname().slice(0, 64),
      hostId: digest(hostPublicKeyB64).slice(0, 16),
      hostPublicKeyB64
    })
    this.pending.clear()
    this.api.local.inviteId = invite.inviteId
    this.api.save()
    return invite
  }
  private saveGrant(p: DesktopPairing, host: boolean) {
    if (
      digest(p.deviceKey) !== p.deviceId ||
      digest(p.hostPublicKeyB64).slice(0, 16) !== p.hostId ||
      p.claimId !== p.grantId ||
      (host
        ? p.hostKey !== this.api.publicKey || p.hostPublicKeyB64 !== this.server.getE2EEPublicKey()
        : p.deviceKey !== this.api.publicKey)
    ) {
      throw new Error('invalid_proof')
    }
    const local = this.api.local
    if (local.grants.some((g) => g.grantId === p.grantId)) {
      return
    }
    const { grantId, hostId, deviceKey, hostPublicKeyB64, hostKey, deviceId } = p
    const g: Grant = {
      grantId,
      hostId,
      deviceKey,
      hostPublicKeyB64,
      hostKey,
      deviceId,
      name: host ? p.deviceName : p.hostName
    }
    if (!host) {
      registerHost(g)
    }
    local.grants.push(g)
    this.api.save()
    if (!host) {
      publishRuntimeEnvironmentCatalogChanged()
    }
  }
  async command(cmd: DesktopCommand): Promise<DesktopView> {
    const api = this.api,
      local = api.local
    const result: DesktopView = { enabled: true }
    if (cmd.action === 'list') {
      const caps = getActiveCloudCapabilities()
      result.trial = caps?.desktopTrial
      result.planExpiresAt = caps?.planExpiresAt
      result.account = api.userId
      result.devices = local.grants.map((g) => ({
        id: g.grantId,
        name: g.name,
        environmentId: g.environmentId,
        route: this.routes.get(g.grantId)
      }))
      return result
    }
    if (this.stopped || this.suspended) {
      throw new Error('forbidden')
    }
    if (cmd.action === 'revoke') {
      this.controls.get(cmd.id)?.close()
    }
    if (this.busy && cmd.action !== 'revoke') {
      throw new Error('conflict')
    }
    if (cmd.action !== 'revoke') {
      this.busy = true
    }
    try {
      if (cmd.action === 'create') {
        result.invite = await this.create()
        return result
      }
      if (cmd.action === 'revoke') {
        const g = local.grants.find((g) => g.grantId === cmd.id)
        this.controls.get(cmd.id)?.close()
        if (cmd.id === local.inviteId) {
          this.cancelInvite()
        } else {
          local.grants = local.grants.filter((row) => row !== g)
          local.revocations.push({ claimId: cmd.id })
          api.save()
          if (g?.environmentId) {
            removeEnvironment(getRuntimeEnvironmentRegistryRoot(), g.environmentId)
            publishRuntimeEnvironmentCatalogChanged()
          }
        }
        await this.drain()
        return result
      }
      let p: DesktopPairing
      if (cmd.action === 'claim') {
        const operation = randomUUID()
        try {
          p = await api.call<DesktopPairing>(
            'claim',
            { code: cmd.code, name: hostname().slice(0, 64) },
            operation
          )
        } catch (e) {
          if (e instanceof Error && errors.has(e.message)) {
            throw e
          }
          p = await api.call<DesktopPairing>('status', { claimOperationId: operation })
        }
      } else if (cmd.action === 'decide') {
        const prev = this.pending.get(cmd.id)
        if (
          !prev ||
          prev.expiresAt <= Date.now() ||
          prev.inviteId !== local.inviteId ||
          prev.state !== 'pending'
        ) {
          throw new Error('expired')
        }
        this.pending.delete(cmd.id)
        if (cmd.approve) {
          this.saveGrant(prev, true)
        }
        const { claimId, hostId, deviceKey } = prev
        try {
          p = await api.call<DesktopPairing>('decide', {
            claimId,
            hostId,
            deviceKey,
            revision: 0,
            approve: cmd.approve
          })
        } catch {
          p = await api.call<DesktopPairing>('status', { claimId })
        }
        if (p.state === 'approved') {
          delete local.inviteId
          api.save()
          result.invite = p.nextInvite ?? (await this.create())
          local.inviteId = result.invite.inviteId
          api.save()
        } else {
          local.grants = local.grants.filter((g) => g.grantId !== claimId)
          api.save()
        }
      } else if (cmd.action === 'status') {
        p = await api.call<DesktopPairing>(
          'status',
          cmd.id === local.inviteId ? { inviteId: cmd.id } : { claimId: cmd.id }
        )
      } else {
        throw new Error('forbidden')
      }
      const host = p.hostKey === api.publicKey
      if (p.state === 'pending' && host && p.inviteId === local.inviteId) {
        this.pending.set(p.claimId, p)
      }
      if (p.state === 'approved' && !host) {
        this.saveGrant(p, false)
        result.environmentId = local.grants.find((g) => g.grantId === p.grantId)?.environmentId
      }
      result.state = p.state
      if (p.claimId) {
        result.claim = {
          id: p.claimId,
          name: host ? p.deviceName : p.hostName,
          checkCode: p.checkCode,
          fingerprint: digest(host ? p.deviceKey : p.hostKey).slice(0, 12),
          expiresAt: p.expiresAt
        }
      }
      return result
    } finally {
      if (cmd.action !== 'revoke') {
        this.busy = false
      }
    }
  }
}
