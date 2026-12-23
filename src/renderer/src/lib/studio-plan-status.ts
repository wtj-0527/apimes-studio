import {
  CONNECTOR_PLAN_EXPIRING_SOON_DAYS,
  TRIAL_WARNING_MS,
  type ConnectorStudioPlan
} from '../../../shared/bots/connector-access'
import type { OrcaProfileAuthStatus } from '../../../shared/orca-profiles/orca-profiles'

export function connectedStudioPlan(
  auth: OrcaProfileAuthStatus | null
): ConnectorStudioPlan | undefined {
  return auth?.state === 'connected' ? auth.capabilities?.studioPlan : undefined
}

export function studioPlanStatus(plan: ConnectorStudioPlan | undefined, now: number) {
  const expiresAt = plan?.expiresAt
  if (!expiresAt || expiresAt < 0 || !Number.isFinite(new Date(expiresAt).getTime())) {
    return null
  }
  const trial = !!plan.trial
  const warning = trial ? TRIAL_WARNING_MS : CONNECTOR_PLAN_EXPIRING_SOON_DAYS * 86_400_000
  return { expiresAt, trial, expired: expiresAt <= now, warn: expiresAt - now <= warning }
}

export function showRelayPlan(
  trial: boolean,
  relayEnabled: boolean,
  planRequired: boolean
): boolean {
  return !planRequired && (!trial || relayEnabled)
}
