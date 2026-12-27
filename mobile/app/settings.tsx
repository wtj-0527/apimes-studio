import { openLinkWithAlert } from '../src/platform/external-links/open-link-with-alert'
import { useRouter } from 'expo-router'
import { accountSettingsItem } from '../src/account/account-settings-item'
import { usePhoneAccountState } from '../src/account/phone-account'
import { useMobileTranslation } from '../src/i18n/use-mobile-translation'
import SettingsMenuScreen from '../src/settings/settings-menu-screen'
import { PendingCredentialCleanupCard } from '../src/settings/pending-credential-cleanup-card'
import { SettingsAppUpdateSection } from '../src/settings/settings-app-update-section'

export default function NativeSettingsRoute() {
  const router = useRouter()
  const t = useMobileTranslation()
  const account = usePhoneAccountState()
  return (
    <SettingsMenuScreen
      push={(route) => router.push(route)}
      accountItem={accountSettingsItem(account, (route) => router.push(route), t)}
      openExternal={openLinkWithAlert}
    >
      <PendingCredentialCleanupCard />
      <SettingsAppUpdateSection />
    </SettingsMenuScreen>
  )
}
