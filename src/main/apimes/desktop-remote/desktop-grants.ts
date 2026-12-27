import type { DesktopPairing } from '../../../shared/apimes/desktop-remote'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import type { Grant } from './desktop-api'
import { DesktopInvitations } from './desktop-invitations'
import {
  registerHost,
  removeSavedComputer,
  restoreSavedPairing,
  savedComputer,
  usesAccount
} from './desktop-saved-computer'

export class DesktopGrants extends DesktopInvitations {
  protected claims = new Map<string, DesktopPairing>()
  /** Claims the user started with Re-pair, by the saved computer they chose. */
  protected repairs = new Map<string, string>()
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
  protected async saveGrant(p: DesktopPairing) {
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
    const check = () => {
      if (this.epoch !== epoch || !this.api.current() || !this.claims.has(grantId)) {
        throw new Error('forbidden')
      }
    }
    const saved = await savedComputer(hostPublicKeyB64, this.repairs.get(grantId))
    const link = saved && !usesAccount(saved) ? saved : undefined
    if (link) {
      // Saved with the grant before the computer changes, so a quit in between can still undo it.
      Object.assign(g, { environmentId: link.id, name: link.name, replacedLink: link })
    } else {
      await registerHost(g, saved)
    }
    try {
      check()
      await this.replaceGrants(g, check)
    } catch (error) {
      if (saved) {
        await restoreSavedPairing(saved, grantId)
      } else if (g.environmentId) {
        await removeSavedComputer(g.environmentId)
      }
      throw error
    }
    if (link) {
      try {
        await registerHost(g, link)
        check()
      } catch (error) {
        await this.forget(g)
        throw error
      }
    }
    this.startFirst(g)
    publishRuntimeEnvironmentCatalogChanged()
    return { environmentId: g.environmentId, ...(saved ? { repaired: true as const } : {}) }
  }
  /** Saves the new grant in place of any the computer had. Those are revoked only once it is kept. */
  private async replaceGrants(g: Grant, check: () => void) {
    const { local } = this.api
    const replaced = local.grants.filter((row) => row.environmentId === g.environmentId)
    const revoked = replaced.map((row) => ({ claimId: row.grantId }))
    g.replacedLink ??= replaced.find((row) => row.replacedLink)?.replacedLink
    const release = this.revocations.hold(revoked)
    local.grants = [...local.grants.filter((row) => !replaced.includes(row)), g]
    local.revocations.push(...revoked)
    let written = false
    try {
      await this.api.save()
      written = true
      check()
    } catch (error) {
      local.grants = [...local.grants.filter((row) => row !== g), ...replaced]
      for (const row of revoked) {
        local.revocations.splice(local.revocations.indexOf(row), 1)
      }
      if (written) {
        await this.api.save()
      }
      throw error
    } finally {
      release()
    }
    for (const row of replaced) {
      this.controls.get(row.grantId)?.close()
      this.holds.delete(row.grantId)
    }
    this.drain()
  }
}
