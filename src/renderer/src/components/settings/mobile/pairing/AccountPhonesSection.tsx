import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { canPhonesSignInToOpen } from '../../../../../../shared/orca-profiles/phone-sign-in-availability'
import type { PairedMobileDevice } from '../../../mobile/paired-mobile-devices'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'
import { PhoneDeviceRow } from './PhoneDeviceRow'

/** The switch for phones signed in to this account, and the ones let in so far. Nothing at all while
 *  the service doesn't offer it and no such phone is left. */
export function AccountPhonesSection({
  devices,
  onRemove
}: {
  devices: readonly PairedMobileDevice[]
  onRemove: (deviceId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const offered =
    useAppStoreKey('orcaProfileAuthStatus', canPhonesSignInToOpen) && !isPairedWebClientWindow()
  const on = useAppStoreKey('settings', (settings) => settings?.accountPhonesCanConnect === true)
  if (!offered && devices.length === 0) {
    return null
  }
  const listLabel = t('auto.components.settings.AccountPhonesSection.list', 'Signed-in phones')
  return (
    <div data-settings-row="" className="py-1">
      {offered ? (
        <SettingsSwitchRow
          label={t(
            'auto.components.settings.AccountPhonesSection.switch',
            'Let phones signed in to the same account connect'
          )}
          description={t(
            'auto.components.settings.AccountPhonesSection.switchDescription',
            'No code to scan. You allow each new phone on this computer first.'
          )}
          checked={on}
          setting="accountPhonesCanConnect"
          onChange={(checked) =>
            void appStoreActions.updateSettings({ accountPhonesCanConnect: checked })
          }
        />
      ) : null}
      {devices.length > 0 ? (
        <div className="py-3">
          <h3 className="mb-2 text-sm font-medium">{listLabel}</h3>
          <SettingsGroupScrollRows
            rowCount={devices.length}
            label={listLabel}
            inset
            rowsClassName="space-y-2"
          >
            {devices.map((device) => (
              <PhoneDeviceRow
                key={device.deviceId}
                name={device.name}
                onRemove={() => onRemove(device.deviceId)}
              >
                <div className="text-muted-foreground text-xs">
                  {t(
                    'auto.components.settings.AccountPhonesSection.lastUsed',
                    'Last used {{when}}',
                    {
                      when: new Date(device.lastSeenAt || device.pairedAt).toLocaleString(
                        intlLocale,
                        {
                          dateStyle: 'short',
                          timeStyle: 'short'
                        }
                      )
                    }
                  )}
                </div>
              </PhoneDeviceRow>
            ))}
          </SettingsGroupScrollRows>
        </div>
      ) : null}
    </div>
  )
}
