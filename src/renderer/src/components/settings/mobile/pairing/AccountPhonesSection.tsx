import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PairedMobileDevice } from '../../../mobile/paired-mobile-devices'
import { SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'
import { PhoneDeviceRow } from './PhoneDeviceRow'

/** The phones signed in to this account that a person let in here. */
export function AccountPhonesSection({
  devices,
  onRemove
}: {
  devices: readonly PairedMobileDevice[]
  onRemove: (deviceId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const listLabel = t('auto.components.settings.AccountPhonesSection.list', 'Signed-in phones')
  if (devices.length === 0) {
    return (
      <div data-settings-row="" className="space-y-1 py-4">
        <h3 className="text-sm font-medium">{listLabel}</h3>
        <p className="text-muted-foreground text-xs">
          {t(
            'apimes.account.signedInPhonesEmpty',
            'None yet. A phone signed in to your APIMes account appears here once it opens this computer.'
          )}
        </p>
      </div>
    )
  }
  return (
    <div data-settings-row="" className="py-4">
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
              {t('auto.components.settings.AccountPhonesSection.lastUsed', 'Last used {{when}}', {
                when: new Date(device.lastSeenAt || device.pairedAt).toLocaleString(intlLocale, {
                  dateStyle: 'short',
                  timeStyle: 'short'
                })
              })}
            </div>
          </PhoneDeviceRow>
        ))}
      </SettingsGroupScrollRows>
    </div>
  )
}
