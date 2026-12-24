import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { useAppStoreKey, useAppStoreFields } from '@/store/use-app-store-keys'
import { useNow } from './window-activity/use-now'
import { connectedStudioPlan, studioPlanStatus } from './studio-plan-status'

export function useStudioPlan(requireFreshStatus = false) {
  const plan = useAppStoreKey('orcaProfileAuthStatus', connectedStudioPlan)
  const now = useNow(60_000, isApimesForkActive() && !!plan?.expiresAt)
  const offset = useAppStoreKey('orcaProfileAuthStatus', (auth) => {
    const caps = auth?.capabilities
    return caps?.refreshedAtSource === 'server' && caps.receivedAt !== undefined
      ? caps.refreshedAt - caps.receivedAt
      : 0
  })
  const pending = useAppStoreFields(
    ['orcaProfileAuthStatusLoading', 'orcaProfileAuthStatusError', 'orcaProfileAuthStatus'],
    (s) =>
      requireFreshStatus &&
      (s.orcaProfileAuthStatusLoading ||
        !!s.orcaProfileAuthStatusError ||
        !s.orcaProfileAuthStatus ||
        (s.orcaProfileAuthStatus.state === 'connected' &&
          !s.orcaProfileAuthStatus.capabilities?.studioPlan))
  )
  if (pending) {
    return undefined
  }
  return isApimesForkActive() ? studioPlanStatus(plan, now + offset) : null
}
