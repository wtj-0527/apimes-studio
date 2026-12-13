// APIMes fork layer (docs/apimes/FORK.md): the switch for the domestic npm/pip/uv mirrors the app
// configures (src/main/apimes/mirrors/apimes-china-mirrors.ts). On unless turned off; off removes
// exactly the config lines the app wrote.
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { isApimesForkActive } from '../../../../../../shared/branding/apimes-fork-mode'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function ApimesChinaMirrorsSetting({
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
  const title = t('apimes.mirrors.title', 'Domestic mirrors')
  const description = t(
    'apimes.mirrors.description',
    'Install npm, pnpm, pip and uv packages and Node.js from mirrors in China (npmmirror, Aliyun). Only fills in where nothing is configured; turning it off removes what the app added.'
  )
  const needle = query.trim().toLowerCase()
  if (needle && !`${title} ${description} npm pip uv mirror`.toLowerCase().includes(needle)) {
    return null
  }
  const on = settings.apimesChinaMirrors !== false
  return (
    <SettingsGroup title={title}>
      <SettingsSwitchRow
        label={t('apimes.mirrors.label', 'Use domestic mirrors')}
        description={description}
        checked={on}
        onChange={() => updateSettings({ apimesChinaMirrors: !on })}
      />
    </SettingsGroup>
  )
}
