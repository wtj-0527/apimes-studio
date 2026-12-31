import { DesktopSession } from './desktop-session'
import { serverNow } from '../../network/server-clock'
import { digest, type Grant } from './desktop-api'
import { withKeyAllowed } from './removed-computers'
import type { Reservation } from './same-account-host'
import type { DesktopInvite, DesktopPairing } from '../../../shared/apimes/desktop-remote'

export function matchesGrant(p: DesktopPairing) {
  return (
    !!p.claimId &&
    p.claimId === p.grantId &&
    Buffer.from(p.deviceKey, 'base64url').length === 32 &&
    Buffer.from(p.hostKey, 'base64url').length === 32 &&
    Buffer.from(p.hostPublicKeyB64, 'base64').length === 32 &&
    digest(p.deviceKey) === p.deviceId &&
    digest(p.hostPublicKeyB64).slice(0, 16) === p.hostId
  )
}
export const sameClaim = (previous: DesktopPairing, p: DesktopPairing) =>
  previous.claimId === p.claimId &&
  previous.inviteId === p.inviteId &&
  previous.hostKey === p.hostKey &&
  previous.hostPublicKeyB64 === p.hostPublicKeyB64

// Long enough to fetch the code and claim it; the Share window has no code meanwhile.
const RESERVED_MS = 45_000

export class DesktopInvitations extends DesktopSession {
  private invite?: DesktopInvite
  private creating?: Promise<DesktopInvite>
  private checking = false
  private reserved?: Reservation & { until: number }
  protected epoch = 0
  private valid(epoch: number) {
    return this.epoch === epoch && !this.stopped && !this.suspended && this.api.current()
  }
  protected override invalidate() {
    this.epoch++
    this.invite = undefined
    this.reserved = undefined
    void this.cancelInvite()
      .then(() => this.drain())
      .catch(() => {})
  }
  /** An invitation for one computer; undefined while another is being made or claimed. It ends the one
   *  in the Share window, as this computer can only have one open. */
  /** Whether one is still being made or claimed. Removing a computer meanwhile ends it. */
  private holdsReserved() {
    const { invite, reserved, creating } = this
    if (
      reserved &&
      !creating &&
      !this.checking &&
      (reserved.until <= performance.now() || invite?.inviteId !== this.api.local.inviteId)
    ) {
      this.reserved = undefined
      this.invite = undefined
      void this.cancelInvite()
        .then(() => this.drain())
        .catch(() => {})
    }
    return this.reserved !== undefined
  }
  protected async reserve(reservation: Reservation) {
    if (this.holdsReserved() || this.checking || this.creating) {
      return undefined
    }
    const reserved = { ...reservation, until: performance.now() + RESERVED_MS }
    this.reserved = reserved
    this.invite = undefined
    try {
      this.creating = this.create(this.epoch, reserved)
      const invite = await this.creating
      if (this.reserved !== reserved || !reserved.allowed()) {
        this.invite = undefined
        await this.cancelInvite()
        this.drain()
        throw new Error('forbidden')
      }
      return invite
    } catch (error) {
      if (this.reserved === reserved) {
        this.reserved = undefined
      }
      throw error
    } finally {
      this.creating = undefined
    }
  }
  protected async offer() {
    if (this.holdsReserved()) {
      return undefined
    }
    if (
      this.invite &&
      this.invite.expiresAt > serverNow() &&
      this.invite.inviteId === this.api.local.inviteId
    ) {
      return this.invite
    }
    if (this.checking) {
      return undefined
    }
    this.creating ??= this.create(this.epoch).finally(() => {
      this.creating = undefined
    })
    return this.creating
  }
  private async create(epoch: number, only?: Reservation) {
    const hostPublicKeyB64 = this.server.getE2EEPublicKey()
    if (!hostPublicKeyB64) {
      throw new Error('unavailable')
    }
    const invite = await this.api.call<DesktopInvite>('create', {
      name: await this.server.publishedComputerName(),
      hostId: digest(hostPublicKeyB64).slice(0, 16),
      hostPublicKeyB64,
      ...(only ? { deviceKey: only.deviceKey, deviceSession: only.session } : {})
    })
    this.api.local.inviteId = invite.inviteId
    await this.api.save()
    if (!this.valid(epoch) || this.api.local.inviteId !== invite.inviteId) {
      await this.cancelInvite()
      throw new Error('forbidden')
    }
    // An older website locks no code, so anyone who got it could claim it.
    if (only && invite.deviceKey !== only.deviceKey) {
      await this.cancelInvite()
      this.drain()
      throw new Error('forbidden')
    }
    this.invite = invite
    return invite
  }
  protected override pollInvite() {
    if (
      this.invite &&
      !this.checking &&
      !this.creating &&
      this.invite.inviteId === this.api.local.inviteId
    ) {
      this.checking = true
      void this.check(this.invite, this.epoch)
        .catch(() => {})
        .finally(() => {
          this.checking = false
          if (!this.invite) {
            this.reserved = undefined
          }
        })
    }
  }
  private async check(invite: DesktopInvite, epoch: number) {
    const { inviteId } = invite
    const { local } = this.api
    const { reserved } = this
    if (invite.expiresAt <= serverNow() || (reserved && reserved.until <= performance.now())) {
      this.invite = undefined
      await this.cancelInvite()
      return
    }
    let p: DesktopPairing
    try {
      p = await this.api.call<DesktopPairing>('status', { inviteId })
    } catch (e) {
      if (
        e instanceof Error &&
        ['forbidden', 'expired', 'revoked', 'invite_invalid'].includes(e.message) &&
        this.invite === invite
      ) {
        this.invite = undefined
        await this.cancelInvite()
      }
      return
    }
    if (!this.valid(epoch) || this.invite !== invite || local.inviteId !== inviteId) {
      return
    }
    if (p.state === 'open') {
      return
    }
    this.invite = undefined
    if (
      p.inviteId !== inviteId ||
      p.hostKey !== this.api.publicKey ||
      p.hostPublicKeyB64 !== this.server.getE2EEPublicKey() ||
      p.state !== 'pending'
    ) {
      await this.cancelInvite()
      return
    }
    const { claimId, deviceKey, hostId, hostPublicKeyB64, deviceId, hostKey, grantId } = p
    const grant: Grant = {
      grantId,
      deviceKey,
      hostId,
      hostPublicKeyB64,
      deviceId,
      hostKey,
      name: p.deviceName,
      pending: true,
      ...(reserved ? { mark: reserved.mark, logins: reserved.logins, announce: true } : {})
    }
    const approve =
      (!reserved || p.deviceKey === reserved.deviceKey) &&
      p.revision === 0 &&
      p.expiresAt === invite.expiresAt &&
      p.expiresAt > serverNow() &&
      matchesGrant(p) &&
      !local.grants.some((g) => g.grantId === grantId) &&
      !local.revocations.some((r) => r.claimId === claimId)
    let committed = false
    try {
      if (approve) {
        local.grants.push(grant)
        await this.api.save()
      }
      if (
        !this.valid(epoch) ||
        local.inviteId !== inviteId ||
        invite.expiresAt <= serverNow() ||
        reserved?.allowed() === false
      ) {
        return
      }
      let decision: DesktopPairing
      try {
        decision = await this.api.call<DesktopPairing>('decide', {
          claimId,
          deviceKey,
          hostId,
          revision: 0,
          approve
        })
      } catch {
        decision = await this.api.call<DesktopPairing>('status', { claimId })
      }
      if (
        !approve ||
        !this.valid(epoch) ||
        local.inviteId !== inviteId ||
        !local.grants.includes(grant) ||
        decision.state !== 'approved' ||
        decision.revision !== 1 ||
        decision.inviteId !== inviteId ||
        decision.claimId !== claimId ||
        decision.deviceKey !== deviceKey ||
        decision.hostKey !== hostKey ||
        decision.hostPublicKeyB64 !== hostPublicKeyB64 ||
        !matchesGrant(decision) ||
        reserved?.allowed() === false
      ) {
        if (decision.nextInvite) {
          local.revocations.push({ inviteId: decision.nextInvite.inviteId })
        }
        return
      }
      delete grant.pending
      let next = decision.nextInvite
      if (next && reserved) {
        local.revocations.push({ inviteId: next.inviteId })
        next = undefined
      }
      this.invite = next
      local.inviteId = next?.inviteId
      const mark = grant.mark ?? this.knownMark(deviceKey)
      local.removed =
        withKeyAllowed(local.removed ?? [], {
          deviceKey,
          mark,
          logins: grant.logins,
          name: grant.name
        }) ?? local.removed
      await this.api.save()
      committed = true
      if (reserved) {
        await this.replaceEarlier(grant)
      }
      this.checkIncoming()
    } finally {
      if (!committed) {
        if (approve) {
          local.revocations.push({ claimId })
          await this.forget(grant)
        }
        if (local.inviteId === inviteId) {
          await this.cancelInvite()
        }
        this.drain()
      }
    }
  }
  /** The install of the computer with this key, once the account's list has told it. */
  protected knownMark(_deviceKey: string): string | undefined {
    return undefined
  }
  /** A computer that removed this one and connects again leaves its earlier access behind. */
  private async replaceEarlier(grant: Grant) {
    const { local } = this.api
    const earlier = local.grants.filter(
      (g) => g !== grant && !g.environmentId && g.deviceKey === grant.deviceKey
    )
    for (const g of earlier) {
      local.revocations.push({ claimId: g.grantId })
      await this.forget(g)
    }
    this.drain()
  }
}
