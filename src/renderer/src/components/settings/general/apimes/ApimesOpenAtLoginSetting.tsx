// APIMes fork layer (docs/apimes/FORK.md): the switch for starting the app at login
// (src/main/apimes/login-item/apimes-open-at-login.ts). Off unless turned on.
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { isApimesForkActive } from '../../../../../../shared/branding/apimes-fork-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function ApimesOpenAtLoginSetting({
  settings,
  updateSettings,
  query
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  query: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!isApimesForkActive()) {
    return null
  }
  const title = t('apimes.openAtLogin.title', 'Startup')
  const description = t(
    'apimes.openAtLogin.description',
    'Start APIMes Studio when you log in to this computer, so bots and automations keep running after a restart.'
  )
  const needle = query.trim().toLowerCase()
  if (needle && !`${title} ${description} login startup boot`.toLowerCase().includes(needle)) {
    return null
  }
  const on = settings.apimesOpenAtLogin === true
  return (
    <SettingsGroup title={title}>
      <SettingsSwitchRow
        label={t('apimes.openAtLogin.label', 'Open at login')}
        description={description}
        checked={on}
        onChange={() => updateSettings({ apimesOpenAtLogin: !on })}
      />
    </SettingsGroup>
  )
}
