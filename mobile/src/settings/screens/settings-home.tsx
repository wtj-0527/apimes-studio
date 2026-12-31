import { accountSettingsItem } from '../../account/account-settings-item'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { openLinkWithAlert } from '../../platform/external-links/open-link-with-alert'
import { PendingCredentialCleanupCard } from '../pending-credential-cleanup-card'
import { useSettingsAppFacts } from '../settings-app-facts'
import { SettingsAppUpdateSection } from '../settings-app-update-section'
import SettingsMenuScreen from '../settings-menu-screen'

export default function SettingsHomeScreen() {
  const router = useRouteHandoff()
  const t = useMobileTranslation()
  const { account } = useSettingsAppFacts()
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
