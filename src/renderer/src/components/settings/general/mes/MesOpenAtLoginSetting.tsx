// Mes fork layer (docs/mes/FORK.md): the switch for starting the app at login
// (src/main/mes/login-item/mes-open-at-login.ts). Off unless turned on.
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { isMesForkActive } from '../../../../../../shared/branding/mes-fork-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function MesOpenAtLoginSetting({
  settings,
  updateSettings,
  query
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  query: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!isMesForkActive()) {
    return null
  }
  const title = t('mes.openAtLogin.title', 'Startup')
  const description = t(
    'mes.openAtLogin.description',
    'Start APIMes Studio when you log in to this computer, so bots and automations keep running after a restart.'
  )
  const needle = query.trim().toLowerCase()
  if (needle && !`${title} ${description} login startup boot`.toLowerCase().includes(needle)) {
    return null
  }
  const on = settings.mesOpenAtLogin === true
  return (
    <SettingsGroup title={title}>
      <SettingsSwitchRow
        label={t('mes.openAtLogin.label', 'Open at login')}
        description={description}
        checked={on}
        onChange={() => updateSettings({ mesOpenAtLogin: !on })}
      />
    </SettingsGroup>
  )
}
