import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useNow } from './window-activity/use-now'
import { connectedStudioPlan, studioPlanStatus } from './studio-plan-status'

export function useStudioPlan() {
  const plan = useAppStoreKey('orcaProfileAuthStatus', connectedStudioPlan)
  const now = useNow(60_000, isApimesForkActive() && !!plan?.expiresAt)
  return isApimesForkActive() ? studioPlanStatus(plan, now) : null
}
