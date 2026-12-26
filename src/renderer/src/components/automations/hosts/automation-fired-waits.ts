import { isRecord } from '../../../../../shared/validation/record'
import type { Automation } from '../../../../../shared/automations/automation-definition'

/** IDs belong to one authority. Apply them before combining hosts with colliding IDs. */
export function firedWaitIds(response: unknown): ReadonlySet<string> {
  const ids = isRecord(response) ? response.firedWaits : undefined
  return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
}

export function pendingAutomationList(automations: Automation[], response: unknown): Automation[] {
  const fired = firedWaitIds(response)
  return fired.size ? automations.filter(({ once, id }) => !once || !fired.has(id)) : automations
}
