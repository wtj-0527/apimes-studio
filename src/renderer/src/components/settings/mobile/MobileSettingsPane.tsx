import { RelayPlanRequiredContext } from '../../mobile/mobile-relay-mint-failure-notice'
import { Trans } from 'react-i18next'
import { i18n } from '@/i18n/i18n'
import { useState } from 'react'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { MobilePane } from './MobilePane'
import { MobileViewsBanner } from './MobileViewsBanner'
import { RemoteMobilePairingPane } from './pairing/RemoteMobilePairingPane'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '@/runtime/hosts/selection/settings-host-scope'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import {
  getMobileOverviewSearchEntry,
  getMobileSidebarShortcutSearchEntry,
  getMobileViewsSearchEntry
} from './mobile-settings-search'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { MobileRelayBetaNotice } from '../../mobile/pairing/MobileRelayBetaNotice'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { getInstallCopy } from '../../mobile/mobile-platform-copy'
import { appStoreActions } from '@/store/actions'

export function MobileSettingsPane({
  hostScope = LOCAL_SETTINGS_HOST_SCOPE
}: {
  hostScope?: SettingsHostScope
}): React.JSX.Element {
  const [planRequired, setPlanRequired] = useState(false)
  const t = useTranslate()
  const showMobileButton = useAppStoreKey(
    'settings',
    (settings) => settings?.showMobileButton === true
  )
  const updateSettings = appStoreActions.updateSettings
  const remoteEnvironmentId =
    hostScope.target.kind === 'environment' && !isPairedWebClientWindow()
      ? hostScope.target.environmentId
      : null

  return (
    <div className="space-y-10">
      <SearchableSetting {...getMobileViewsSearchEntry(t)} className="py-0!">
        <MobileViewsBanner />
      </SearchableSetting>

      <SettingsGroup>
        <SearchableSetting
          title={t('auto.components.settings.MobileSettingsPane.e7a3ae8c4e', 'Mobile')}
          description={t(
            'auto.components.settings.MobileSettingsPane.174f4a3c6d',
            'Control terminals and agents from your phone.'
          )}
          keywords={getMobileOverviewSearchEntry().keywords}
          className="py-3"
        >
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>
              <Trans
                i18n={i18n}
                defaults={t(
                  'auto.components.settings.MobileSettingsPane.installInstructions',
                  'Install Orca Mobile on your phone from the <ios>App Store</ios> or via the <android>Android APK</android>, then pair below.'
                )}
                components={{
                  ios: (
                    <button
                      type="button"
                      onClick={(event) => openAppHttpLink(getInstallCopy('ios', t).url, { event })}
                      className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                    />
                  ),
                  android: (
                    <button
                      type="button"
                      onClick={(event) =>
                        openAppHttpLink(getInstallCopy('android', t).url, { event })
                      }
                      className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                    />
                  )
                }}
              />
            </p>
            <MobileRelayBetaNotice planRequired={planRequired} />
          </div>
        </SearchableSetting>

        <SearchableSetting
          title={t(
            'auto.components.settings.MobileSettingsPane.49089c92b3',
            'Show APIMes Studio Mobile button'
          )}
          description={t(
            'auto.components.settings.MobileSettingsPane.682293cadf',
            'Show the Orca Mobile button at the top of the left sidebar.'
          )}
          keywords={getMobileSidebarShortcutSearchEntry().keywords}
        >
          {/* Why: the in-page removal toast points users to Settings > Mobile. */}
          <SettingsSwitchRow
            label={t(
              'auto.components.settings.MobileSettingsPane.49089c92b3',
              'Show APIMes Studio Mobile button'
            )}
            description={t(
              'auto.components.settings.MobileSettingsPane.d4f2b65f30',
              'Show the Orca Mobile shortcut in the sidebar.'
            )}
            checked={showMobileButton}
            onChange={() => updateSettings({ showMobileButton: !showMobileButton })}
          />
        </SearchableSetting>
      </SettingsGroup>

      <SettingsGroup>
        {remoteEnvironmentId !== null ? (
          !hostScope.available ? (
            <div className="py-4">
              <SettingsHostScopeUnavailableNotice />
            </div>
          ) : (
            <RemoteMobilePairingPane
              key={remoteEnvironmentId}
              environmentId={remoteEnvironmentId}
            />
          )
        ) : (
          <RelayPlanRequiredContext.Provider value={setPlanRequired}>
            <MobilePane />
          </RelayPlanRequiredContext.Provider>
        )}
      </SettingsGroup>
    </div>
  )
}
