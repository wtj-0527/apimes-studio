import type { DesktopPairing } from '../../../shared/apimes/desktop-remote'
import type { DesktopApi, Grant } from './desktop-api'
import type { LoginHold } from './desktop-login'

type Revocation = DesktopApi['local']['revocations'][number]

/** Sends queued revocations to the service until each is accepted. */
export class DesktopRevocations {
  private busy = new Set<Revocation>()
  constructor(
    private api: DesktopApi,
    private forget: (g: Grant) => Promise<unknown>,
    private login: Pick<LoginHold, 'clear' | 'refused'>
  ) {}
  /** Keeps these from being sent, whatever asks for it, until released. */
  hold(rows: Revocation[]) {
    rows.forEach((row) => this.busy.add(row))
    return () => rows.forEach((row) => this.busy.delete(row))
  }
  drain() {
    for (const r of this.api.local.revocations) {
      if (this.busy.has(r)) {
        continue
      }
      this.busy.add(r)
      void this.revoke(r)
        .then(() => this.login.clear())
        .catch((error) => this.login.refused(error))
        .finally(() => this.busy.delete(r))
    }
  }
  private async revoke(r: Revocation) {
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
}
