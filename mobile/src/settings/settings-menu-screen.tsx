import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { feedbackOptions } from './feedback-options'
import { Shield, Globe, MessagesSquare } from '../components/icons/app-icons'
import { useState, type ReactNode } from 'react'
import { useRouter } from 'expo-router'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { ListRow } from '../components/list/ListGroup'
import { useMobileDefaultSessionViewPreference } from '../session/use-mobile-default-session-view-preference'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { MobileSettingsSection } from './mobile-settings-menu'
import { mobileSettingsMenuGroups } from './mobile-settings-menu-items'
import { SettingsScreen } from './settings-screen-frame'
import { appearanceOptions } from './appearance-settings-screen'
import { useMobileAppearancePreference } from '../theme/mobile-appearance'
import { useMobileTranslation } from '../i18n/use-mobile-translation'

export default function SettingsMenuScreen({
  push,
  onBack,
  openExternal,
  children
}: {
  push: (route: string) => void
  onBack?: () => void
  openExternal: (url: string) => Promise<unknown>
  /** Notices that need the user, between the surfaces and help. */
  children?: ReactNode
}) {
  const t = useMobileTranslation()
  const [feedbackVisible, setFeedbackVisible] = useState(false)
  const router = useRouter()
  const preference = useMobileAppearancePreference()
  const [looks, surfaces, help] = mobileSettingsMenuGroups({
    push,
    openExternal: (url) => void openExternal(url),
    appearanceValue: appearanceOptions(t).find((option) => option.value === preference)?.label,
    showFeedback: () => setFeedbackVisible(true),
    t
  })
  return (
    <SettingsScreen
      title={t('common.settings', 'Settings')}
      onBack={onBack ?? (() => router.back())}
    >
      <MobileSettingsSection first items={looks} />
      <MobileSettingsSection items={surfaces}>
        <DefaultSessionViewRow />
      </MobileSettingsSection>
      {children}
      <MobileSettingsSection items={help} />
      <ActionSheetModal
        visible={feedbackVisible}
        onClose={() => setFeedbackVisible(false)}
        title={t('settings.feedback.title', 'Send feedback')}
        actions={feedbackOptions(t).map(({ id, label, hint, url }) => ({
          id,
          label,
          hint,
          hintLines: 0,
          icon: id === 'ticket' ? Shield : Globe,
          closeBeforePress: true,
          onPress: () => void openExternal(url)
        }))}
      />
    </SettingsScreen>
  )
}

function DefaultSessionViewRow() {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { defaultView, setDefaultView } = useMobileDefaultSessionViewPreference()
  const label = t('settings.nativeChatSettingsScreen.openInChat', 'Open agent sessions in chat')
  return (
    <ListRow
      title={label}
      wrapTitle
      leading={<MessagesSquare size={18} color={colors.textSecondary} />}
      accessory={
        <MobileSwitch
          accessibilityLabel={label}
          value={defaultView === 'chat'}
          onValueChange={(next) => setDefaultView(next ? 'chat' : 'terminal')}
        />
      }
    />
  )
}
