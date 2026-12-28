import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PairedMobileDevice } from '../../../mobile/paired-mobile-devices'
import { SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'
import { PhoneDeviceRow } from './PhoneDeviceRow'

/** The phones signed in to this account that a person let in here; nothing while there are none. */
export function AccountPhonesSection({
  devices,
  onRemove
}: {
  devices: readonly PairedMobileDevice[]
  onRemove: (deviceId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (devices.length === 0) {
    return null
  }
  const listLabel = t('auto.components.settings.AccountPhonesSection.list', 'Signed-in phones')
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
