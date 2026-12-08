// Mes fork layer (docs/mes/FORK.md): the switch for the domestic npm/pip/uv mirrors the app
// configures (src/main/mes/mirrors/mes-china-mirrors.ts). On unless turned off; off removes
// exactly the config lines the app wrote.
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { isMesForkActive } from '../../../../../../shared/branding/mes-fork-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function MesChinaMirrorsSetting({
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
  const title = t('mes.mirrors.title', 'Domestic mirrors')
  const description = t(
    'mes.mirrors.description',
    'Install npm, pnpm, pip and uv packages and Node.js from mirrors in China (npmmirror, Aliyun). Only fills in where nothing is configured; turning it off removes what the app added.'
  )
  const needle = query.trim().toLowerCase()
  if (needle && !`${title} ${description} npm pip uv mirror`.toLowerCase().includes(needle)) {
    return null
  }
  const on = settings.mesChinaMirrors !== false
  return (
    <SettingsGroup title={title}>
      <SettingsSwitchRow
        label={t('mes.mirrors.label', 'Use domestic mirrors')}
        description={description}
        checked={on}
        onChange={() => updateSettings({ mesChinaMirrors: !on })}
      />
    </SettingsGroup>
  )
}
