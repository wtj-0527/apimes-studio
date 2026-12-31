import { useAppSettings } from '../mobile-web-shell/bridge/app-page/page-app-settings'
import type { SettingsAppFacts } from './settings-app-facts'

export function useSettingsAppFacts(): SettingsAppFacts {
  const settings = useAppSettings()
  const account = settings?.account
  return {
    account: account
      ? {
          deletesAccounts: false,
          account: account.email === null ? null : { email: account.email },
          signedOutByService: account.signedOut,
          lastProblem: null,
          endedByService: false,
          signOutUnconfirmed: false
        }
      : 'off',
    version: settings?.version ?? null,
    versionLabel: settings?.versionLabel ?? '',
    updateAvailable: Boolean(settings?.appUpdate?.available)
  }
}
