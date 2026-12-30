import { ListRow } from '../../components/list/ListGroup'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { SettingsSection } from '../../settings/settings-screen-frame'

type Props = {
  value: boolean
  /** Alerts are off, so there is nothing to stay connected for. */
  waitsForAlerts: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
  onOpenSystemSettings: () => void
}

/** Android only. Shown with alerts off too, so what was turned on can always be turned off. */
export function BackgroundKeepAliveSection({
  value,
  waitsForAlerts,
  disabled,
  onChange,
  onOpenSystemSettings
}: Props) {
  const t = useMobileTranslation()
  const title = t(
    'notifications.notificationDeliverySection.keepRelayAlive',
    'Keep Relay connected in background'
  )
  return (
    <SettingsSection>
      <ListRow
        key="keepRelayAliveInBackground"
        title={title}
        subtitle={
          waitsForAlerts
            ? t(
                'notifications.notificationDeliverySection.keepRelayAliveNeedsAlerts',
                'Works only while notifications are on'
              )
            : t(
                'notifications.notificationDeliverySection.keepRelayAliveHint',
                'Shows an ongoing notification and may use more battery'
              )
        }
        accessory={
          <MobileSwitch
            accessibilityLabel={title}
            testID="notification-keepRelayAliveInBackground"
            value={value}
            disabled={disabled}
            onValueChange={onChange}
          />
        }
      />
      {value ? (
        <ListRow
          key="allowBackground"
          title={t(
            'notifications.notificationDeliverySection.allowBackground',
            'Allow background activity'
          )}
          subtitle={t(
            'notifications.notificationDeliverySection.allowBackgroundHint',
            'Still disconnecting? Allow battery use and autostart in system settings'
          )}
          testID="notification-allow-background"
          navigates
          onPress={onOpenSystemSettings}
        />
      ) : null}
    </SettingsSection>
  )
}
