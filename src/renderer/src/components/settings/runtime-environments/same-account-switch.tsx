import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { letsSameAccountIn } from '#shared/settings/apimes-global-settings'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { useRuntimeServersPage } from './runtime-servers-page-context'

/** Whether the account's other computers may connect here with one click. */
export function SameAccountSwitch(): React.JSX.Element | null {
  const t = useTranslate()
  const { desktop, others } = useRuntimeServersPage()
  const on = useAppStoreKey('settings', (settings) => !settings || letsSameAccountIn(settings))
  // Turned off, it stays in reach wherever the feature can't be read.
  if (!desktop.enabled || (on && !others.computers)) {
    return null
  }
  return (
    <SettingsSwitchRow
      className="w-full border-t border-border"
      setting="apimesSameAccountComputers"
      label={t('desktopAccess.sameAccount', 'Let computers on the same account connect directly')}
      description={t(
        'desktopAccess.sameAccountHint',
        'They connect with one click, with nothing to allow here, and can use this computer’s files and terminal. Turning this off keeps computers that are already connected.'
      )}
      checked={on}
      onChange={() => void appStoreActions.updateSettings({ apimesSameAccountComputers: !on })}
    />
  )
}
