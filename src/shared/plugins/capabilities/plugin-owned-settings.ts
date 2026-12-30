import type { GlobalSettings } from '../../settings/global-settings-types'
import {
  normalizePluginThemeSettings,
  type PluginThemeSettingsInput
} from '../appearance/plugin-theme-settings'
import {
  normalizePluginFileTypeSuggestionSettings,
  type PluginFileTypeSuggestionSettingsInput
} from '../contributions/plugin-file-type'
import {
  normalizePluginFileOpenChoiceSettings,
  type PluginFileOpenChoiceSettingsInput
} from '../contributions/plugin-file-open-choice'
import {
  normalizePluginUpdatePolicySettings,
  type PluginUpdatePolicySettingsInput
} from '../catalog/plugin-update-policy'

type PluginOwnedSettingsInput = PluginThemeSettingsInput &
  PluginFileTypeSuggestionSettingsInput &
  PluginFileOpenChoiceSettingsInput &
  PluginUpdatePolicySettingsInput

/** Bounds every setting that plugins or plugin UI write; only keys present in `input` return. */
export function normalizePluginOwnedSettings(
  input: PluginOwnedSettingsInput
): Partial<GlobalSettings> {
  return {
    ...normalizePluginThemeSettings(input),
    ...normalizePluginFileTypeSuggestionSettings(input),
    ...normalizePluginFileOpenChoiceSettings(input),
    ...normalizePluginUpdatePolicySettings(input)
  }
}
