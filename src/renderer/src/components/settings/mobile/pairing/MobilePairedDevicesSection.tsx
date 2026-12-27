import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PairedMobileDevice } from '../../../mobile/paired-mobile-devices'
import { LegacyEncryptionNotice } from '../../legacy-encryption-notice'
import { formatPairedAt } from '@/components/mobile/paired-device-time'
import { SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'
import { PhoneDeviceRow } from './PhoneDeviceRow'

type MobilePairedDevicesSectionProps = {
  devices: readonly PairedMobileDevice[]
  hasQrCode: boolean
  onRevokeDevice: (deviceId: string) => void
}

export function MobilePairedDevicesSection({
  devices,
  hasQrCode,
  onRevokeDevice
}: MobilePairedDevicesSectionProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const title = t('auto.components.settings.MobilePane.5f539ff331', 'Paired phones')
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {devices.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {hasQrCode
            ? t(
                'auto.components.settings.MobilePane.1592afcc7a',
                'No phones paired yet. Scan the QR code with the APIMes Studio mobile app.'
              )
            : t('auto.components.settings.MobilePane.1b1b70279a', 'No phones paired yet.')}
        </p>
      ) : (
        <div className="space-y-2">
          <SettingsGroupScrollRows
            rowCount={devices.length}
            label={title}
            inset
            rowsClassName="space-y-2"
          >
            {devices.map((device) => (
              <PhoneDeviceRow
                key={device.deviceId}
                name={device.name}
                onRemove={() => onRevokeDevice(device.deviceId)}
              >
                <div className="text-muted-foreground text-xs">
                  {t('auto.components.settings.MobilePane.254a6d09e4', 'Paired')}{' '}
                  {formatPairedAt(device.pairedAt, intlLocale)}
                  {device.keyFingerprint ? (
                    <span className="ml-2 font-mono text-[11px]">{device.keyFingerprint}</span>
                  ) : null}
                </div>
                {device.usesLegacyEncryption ? (
                  <LegacyEncryptionNotice
                    message={t(
                      'auto.components.settings.MobilePane.legacyEncryption',
                      'Uses older encryption. Update the Orca app on this device.'
                    )}
                  />
                ) : device.olderPairingMethod ? (
                  <div className="text-muted-foreground text-xs">
                    {t(
                      'auto.components.settings.MobilePane.olderPairingMethod',
                      'Uses an older pairing method. Update the Orca app on this phone.'
                    )}
                  </div>
                ) : null}
              </PhoneDeviceRow>
            ))}
          </SettingsGroupScrollRows>
        </div>
      )}
      {devices.length > 0 && (
        <p className="text-muted-foreground mt-3 text-xs">
          {t(
            'auto.components.settings.MobilePane.3939fd062c',
            'Removing a phone disconnects it immediately.'
          )}
        </p>
      )}
    </div>
  )
}
