import { desktopLinks } from './desktop-links'
import { desktopRoutes } from '../../../shared/apimes/desktop-remote'
import { DesktopMeasurement } from './desktop-measurement'
import { DesktopGrants } from './desktop-grants'
import { DesktopInvitations, matchesGrant, sameClaim } from './desktop-invitations'
import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import type { PendingComputerAsk } from '#shared/connector-computer-contract'
import type { DesktopProof } from './desktop-key-proof'
import { sameComputer } from './removed-computers'
import { SameAccountComputers, type OpenedComputer } from './same-account-computers'
import { randomUUID } from 'node:crypto'
import type {
  DesktopCommand,
  DesktopView,
  DesktopPairing,
  ProbeResult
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
  'computer_outdated',
  'computer_removed',
  'computer_not_found',
  'device_unproven',
  'host_unproven',
  'sign_in_again',
  'direct_unavailable',
  'direct_off',
  'too_many',
  'trial_needed',
  'storage'
])
export class DesktopService extends DesktopInvitations {
  private grants = new DesktopGrants({
    api: this.api,
    epoch: () => this.epoch,
    hold: (rows) => this.revocations.hold(rows),
    drain: () => this.drain(),
    forget: (g) => this.forget(g),
    release: (g) => {
      this.controls.get(g.grantId)?.close()
      this.holds.delete(g.grantId)
    },
    startFirst: (g) => this.startFirst(g)
  })
  private joining = false
  /** Set once the website can be asked for it. */
  proof?: DesktopProof
  readonly computers = new SameAccountComputers({
    api: this.api,
    publicKey: () => this.server.getE2EEPublicKey(),
    computerName: () => this.server.publishedComputerName(),
    online: (environmentId) =>
      this.api.local.grants.some(
        (g) => g.environmentId === environmentId && this.routes.has(g.grantId)
      ),
    proof: () => this.proof,
    reserve: (reservation) => this.reserve(reservation)
  })
  /** Another computer of the account asks to open this one. */
  async answerComputer(ask: PendingComputerAsk) {
    return this.stopped || this.suspended ? 'later' : this.computers.answer(ask)
  }
  protected override knownMark(deviceKey: string) {
    return this.computers.mark(deviceKey)
  }
  private measurement = new DesktopMeasurement()
  protected override invalidate() {
    this.grants.invalidate()
    this.computers.stop()
    super.invalidate()
  }
  private async measure({
    id,
    route,
    token
  }: Extract<DesktopCommand, { action: 'measure' }>): Promise<ProbeResult> {
    const own = this.controls.get(id)
    if (own) {
      return own.grant.environmentId && this.preferences[route]
        ? this.measurement.run(own, route, token)
        : 'failed'
    }
    // A shared agent's host always keeps its relay link, whatever this account's computers may use.
    const stoppedBy = route === 'peer' ? route : null
    return stoppedBy && !this.preferences[stoppedBy]
      ? 'failed'
      : this.measurement.run(desktopLinks.sharedHost?.(id), route, token, stoppedBy)
  }
  async command(cmd: DesktopCommand): Promise<DesktopView> {
    const api = this.api,
      local = api.local
    const result: DesktopView = { enabled: true }
    if (cmd.action === 'list') {
      result.preferences = this.preferences
      result.trial = getActiveCloudCapabilities()?.desktopTrial
      result.account = api.userId
      result.removed = this.computers.removed()
      result.devices = local.grants
        .filter((g) => !g.pending)
        .map((g) => ({
          id: g.grantId,
          ...(g.environmentId ? {} : { deviceKey: g.deviceKey }),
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
    if (cmd.action === 'computers') {
      return Object.assign(result, await this.computers.others())
    }
    if (cmd.action === 'cancelOpen') {
      this.computers.cancel(cmd.token)
      return result
    }
    if (cmd.action === 'removeComputer') {
      await this.removeComputer(cmd.id)
      return result
    }
    if (cmd.action === 'allowComputer') {
      await this.computers.allow(cmd.id)
      return result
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
        if (cmd.route === 'peer') {
          desktopLinks.peerSwitched.forEach((switched) => switched())
        }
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
      result.probe = await this.measure(cmd)
      return result
    }
    if (cmd.action === 'finishFirst') {
      const attempt = this.first.get(cmd.id)
      const reason = this.holds.get(cmd.id)?.error ?? attempt?.error
      attempt?.stop()
      const undone = this.undone.get(cmd.id)
      if (undone && !(await undone)) {
        result.error = 'storage'
        return result
      }
      if (undone) {
        this.undone.delete(cmd.id)
        result.restored = true
      }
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
      this.grants.drop(cmd.id)
      const g = local.grants.find((g) => g.grantId === cmd.id)
      if (g && !g.environmentId) {
        await this.removeComputer(g.deviceKey)
        return result
      }
      local.revocations.push({ claimId: cmd.id })
      await (g ? this.forget(g) : api.save())
      this.drain()
      return result
    }
    const epoch = this.epoch
    const opened = cmd.action === 'open' ? await this.computers.open(cmd) : undefined
    if (this.joining) {
      throw new Error('conflict')
    }
    this.joining = true
    try {
      let p: DesktopPairing
      if (cmd.action === 'claim' || opened) {
        const code = opened?.code ?? (cmd.action === 'claim' ? cmd.code : '')
        const operation = randomUUID()
        try {
          p = await api.call<DesktopPairing>(
            'claim',
            { code, name: await this.server.publishedComputerName() },
            operation
          )
        } catch (e) {
          if (e instanceof Error && errors.has(e.message)) {
            throw e
          }
          p = await api.call<DesktopPairing>('status', { claimOperationId: operation })
        }
      } else if (cmd.action === 'status') {
        const previous = this.grants.claims.get(cmd.id)
        if (!previous) {
          throw new Error('expired')
        }
        p = await api.call<DesktopPairing>('status', { claimId: cmd.id })
        if (!this.grants.claims.has(cmd.id) || !sameClaim(previous, p)) {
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
        if (opened && !(await this.isFrom(opened, p))) {
          throw new Error('invalid_proof')
        }
        this.grants.claims.set(p.claimId, p)
        if (opened?.replaces) {
          this.grants.replacements.set(p.claimId, opened.replaces)
        }
        if (cmd.action === 'claim' && cmd.environmentId) {
          this.grants.repairs.set(p.claimId, cmd.environmentId)
        }
        if (p.state === 'pending') {
          result.claim = { id: p.claimId }
          return result
        }
        try {
          Object.assign(result, await this.grants.save(p))
          result.claim = { id: p.claimId }
        } catch (e) {
          await this.command({ action: 'revoke', id: p.claimId })
          throw e
        }
      }
      this.grants.drop(p.claimId)
      return result
    } finally {
      this.joining = false
    }
  }
  /** Ends every access of a computer that connects here, whichever grant it uses by now. */
  private async removeComputer(deviceKey: string) {
    const { local } = this.api
    const incoming = local.grants.filter((g) => !g.environmentId)
    const known = incoming.find((g) => g.deviceKey === deviceKey) ?? this.announced.get(deviceKey)
    if (!known) {
      throw new Error('computer_not_found')
    }
    const itself = { ...known, mark: known.mark ?? this.computers.mark(deviceKey) }
    const gone = incoming.filter((g) => sameComputer(g, itself))
    for (const one of [...gone, itself]) {
      this.computers.keepOut(one)
    }
    local.revocations.push(...gone.map((g) => ({ claimId: g.grantId })))
    if (local.inviteId) {
      local.revocations.push({ inviteId: local.inviteId })
      delete local.inviteId
    }
    await this.api.save()
    for (const g of gone) {
      await this.forget(g)
    }
    this.drain()
  }
  /** Whether a code came from the computer that was chosen, for this one alone; any other claim is
   *  given up. */
  private async isFrom({ publicKey }: OpenedComputer, p: DesktopPairing) {
    if (p.hostPublicKeyB64 === publicKey && p.locked === true) {
      return true
    }
    this.api.local.revocations.push({ claimId: p.claimId })
    await this.api.save()
    this.drain()
    return false
  }
}
