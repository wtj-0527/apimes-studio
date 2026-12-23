import { RuntimeEnvironmentStoreError } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { DesktopSession } from './desktop-session'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { digest, type Grant } from './desktop-api'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import {
  addEnvironmentFromPairingCode,
  removeEnvironment
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type {
  DesktopCommand,
  DesktopView,
  DesktopPairing,
  DesktopInvite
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
  } catch (error) {
    const code =
      error instanceof RuntimeEnvironmentStoreError ? error.pairingFailure?.errorCode : undefined
    if (code === 'nameTaken') {
      throw new Error('name_taken')
    }
    if (code?.startsWith('alreadyPaired')) {
      throw new Error('duplicate')
    }
    throw error
  }
}
export const errors = new Set([
  'name_taken',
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
    void this.cancelInvite()
      .then(() => this.drain())
      .catch(() => {})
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
    await this.api.save()
    return invite
  }
  private async saveGrant(p: DesktopPairing, host: boolean) {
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
      await registerHost(g)
    }
    local.grants.push(g)
    await this.api.save()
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
          await this.cancelInvite()
        } else {
          local.grants = local.grants.filter((row) => row !== g)
          local.revocations.push({ claimId: cmd.id })
          await api.save()
          if (g?.environmentId) {
            await removeEnvironment(getRuntimeEnvironmentRegistryRoot(), g.environmentId)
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
          await this.saveGrant(prev, true)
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
          await api.save()
          result.invite = p.nextInvite ?? (await this.create())
          local.inviteId = result.invite.inviteId
          await api.save()
        } else {
          local.grants = local.grants.filter((g) => g.grantId !== claimId)
          await api.save()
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
        await this.saveGrant(p, false)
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
