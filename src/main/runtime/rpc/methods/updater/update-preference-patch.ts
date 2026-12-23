import type { UpdateCardSnapshot } from '../../../../../shared/updater/update-card'
import type { UpdatePreference } from '../../../../../shared/rpc-contract/updater/updater-params'
import {
  automaticUpdateSettingsForMode,
  normalizeAutomaticUpdateMode
} from '../../../../../shared/updater/automatic-update-mode'
import { normalizeUpdateDelayDays } from '../../../../../shared/updater/update-delay'

export function updatePreferencePatch(
  policy: UpdateCardSnapshot['preferences'],
  change: UpdatePreference
) {
  if (!policy || policy.mode === 'disabled') {
    throw new Error('update_settings_locked')
  }
  if ('mode' in change) {
    if (policy.mode === 'forced' || (policy.mode === 'minimum' && change.mode === 'off')) {
      throw new Error('update_settings_locked')
    }
    return automaticUpdateSettingsForMode(normalizeAutomaticUpdateMode(change.mode))
  }
  if (policy.delayLocked) {
    throw new Error('update_settings_locked')
  }
  return { updateDelayDays: normalizeUpdateDelayDays(change.delayDays) }
}
