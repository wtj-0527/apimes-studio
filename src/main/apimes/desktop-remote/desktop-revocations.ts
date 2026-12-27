import type { DesktopApi, Grant } from './desktop-api'
import type { DesktopPairing } from '../../../shared/apimes/desktop-remote'

export async function revokeRemote(
  api: DesktopApi,
  r: DesktopApi['local']['revocations'][number],
  forget: (grant: Grant) => Promise<void>
) {
  const { revocations } = api.local
  try {
    try {
      await api.call('revoke', r)
    } catch (e) {
      if (!r.inviteId || !(e instanceof Error) || e.message !== 'conflict') {
        throw e
      }
      const state = await api.call<DesktopPairing>('status', { inviteId: r.inviteId })
      if (state.inviteId !== r.inviteId || !state.claimId || state.hostKey !== api.publicKey) {
        throw e
      }
      r.claimId = state.claimId
      delete r.inviteId
      const grant = api.local.grants.find((g) => g.grantId === r.claimId)
      await (grant ? forget(grant) : api.save())
      await api.call('revoke', r)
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
    await api.save()
  }
}
