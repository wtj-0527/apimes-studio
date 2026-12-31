import type { DesktopPairing } from '../../../shared/apimes/desktop-remote'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { findEnvironmentWithHostKey } from '#shared/remote-runtime/host-catalog/runtime-environment-host-key-match'
import type { DesktopApi, Grant } from './desktop-api'
import type { DesktopRevocations } from './desktop-revocations'
import {
  registerHost,
  removeSavedComputer,
  restoreSavedPairing,
  savedComputer,
  usesAccount
} from './desktop-saved-computer'

/** What saving a grant needs from the session that will use it. */
type GrantSession = {
  api: Pick<DesktopApi, 'local' | 'save' | 'current'>
  /** Changes when the session sleeps, signs out or stops. */
  epoch: () => number
  hold: DesktopRevocations['hold']
  drain: () => void
  forget: (g: Grant) => Promise<unknown>
  /** Closes the connection of a grant that was replaced. */
  release: (g: Grant) => void
  startFirst: (g: Grant) => void
}

/** Claims in progress on this computer, and the grants they turn into. */
export class DesktopGrants {
  readonly claims = new Map<string, DesktopPairing>()
  /** Claims the user started with Re-pair, by the saved computer they chose. */
  readonly repairs = new Map<string, string>()
  /** Claims of a computer whose data was wiped, by the saved computer it was. */
  readonly replacements = new Map<string, string>()
  constructor(private session: GrantSession) {}
  invalidate() {
    for (const claimId of this.claims.keys()) {
      this.session.api.local.revocations.push({ claimId })
    }
    if (this.claims.size) {
      void this.session.api.save().catch(() => {})
    }
    this.claims.clear()
    this.repairs.clear()
    this.replacements.clear()
  }
  drop(claimId: string) {
    this.claims.delete(claimId)
    this.repairs.delete(claimId)
    this.replacements.delete(claimId)
  }
  async save(p: DesktopPairing) {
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
    const epoch = this.session.epoch()
    const check = () => {
      if (
        this.session.epoch() !== epoch ||
        !this.session.api.current() ||
        !this.claims.has(grantId)
      ) {
        throw new Error('forbidden')
      }
    }
    const saved = await savedComputer(
      hostPublicKeyB64,
      this.repairs.get(grantId),
      this.replacements.get(grantId)
    )
    // Back if this pairing never connects: an access link, a computer now under a new key, or one whose
    // access ended with a sign-in.
    const link =
      saved &&
      (!usesAccount(saved) ||
        !findEnvironmentWithHostKey([saved], hostPublicKeyB64) ||
        !this.session.api.local.grants.some((row) => row.environmentId === saved.id))
        ? saved
        : undefined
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
        await this.session.forget(g)
        throw error
      }
    }
    this.session.startFirst(g)
    publishRuntimeEnvironmentCatalogChanged()
    return { environmentId: g.environmentId, ...(saved ? { repaired: true as const } : {}) }
  }
  /** Saves the new grant in place of any the computer had. Those are revoked only once it is kept. */
  private async replaceGrants(g: Grant, check: () => void) {
    const { local } = this.session.api
    const replaced = local.grants.filter((row) => row.environmentId === g.environmentId)
    const proven = replaced.filter((row) => !row.replacedLink)
    const kept = [
      ...(g.replacedLink ? proven : []),
      ...replaced.flatMap((row) => row.replacedGrants ?? [])
    ]
    const revoked = replaced
      .filter((row) => !kept.includes(row))
      .map((row) => ({ claimId: row.grantId }))
    g.replacedLink = replaced.find((row) => row.replacedLink)?.replacedLink ?? g.replacedLink
    if (kept.length) {
      g.replacedGrants = kept
    }
    const release = this.session.hold(revoked)
    local.grants = [...local.grants.filter((row) => !replaced.includes(row)), g]
    local.revocations.push(...revoked)
    let written = false
    try {
      await this.session.api.save()
      written = true
      check()
    } catch (error) {
      local.grants = [...local.grants.filter((row) => row !== g), ...replaced]
      for (const row of revoked) {
        local.revocations.splice(local.revocations.indexOf(row), 1)
      }
      if (written) {
        await this.session.api.save()
      }
      throw error
    } finally {
      release()
    }
    for (const row of replaced) {
      this.session.release(row)
    }
    this.session.drain()
  }
}
