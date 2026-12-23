import { useState, type ReactNode } from 'react'
import { View, Text, Pressable } from 'react-native'
import { Globe, Send } from '../components/icons/app-icons'
import Svg, { Path } from 'react-native-svg'
import { ApimesStudioLogo } from '../components/icons/ApimesStudioLogo'
import {
  APIMES_STUDIO_WEBSITE_URL,
  APIMES_TELEGRAM_URL,
  APIMES_X_URL
} from '../../../src/shared/apimes/apimes-studio-downloads'
import { LIST_LEADING_INSET, ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { SettingsScreen, SettingsSection } from './settings-screen-frame'

function XIcon({ size = 16, color }: { size?: number; color?: string }) {
  const colors = useMobileColors()
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color ?? colors.textSecondary}>
      <Path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </Svg>
  )
}

export default function AboutScreen({
  onBack,
  openExternal,
  versionLabel,
  onVersionPress,
  children
}: {
  onBack: () => void
  openExternal: (url: string) => Promise<unknown>
  versionLabel: string
  /** The app's hidden crash test counts taps here. */
  onVersionPress?: () => void
  /** The app's update rows, under the links. */
  children?: ReactNode
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [error, setError] = useState(false)
  const openLink = (url: string) => {
    setError(false)
    void openExternal(url).catch(() => setError(true))
  }

  return (
    <SettingsScreen title={t('settings.aboutScreen.title', 'About')} onBack={onBack}>
      <View style={styles.brand}>
        <ApimesStudioLogo size={56} />
        <Text style={styles.brandName}>APIMes</Text>
        <Text style={styles.brandSub}>
          {/* APIMes fork layer: APIMes Studio's own line, not Orca's tagline. */}
          {t('apimes.aboutScreen.tagline', 'Your desktop’s coding agents, in your pocket')}
        </Text>
      </View>

      {/* APIMes fork layer: APIMes's own site and community, not Orca's. */}
      <SettingsSection first separatorInset={LIST_LEADING_INSET}>
        <ListRow
          key="website"
          title="apimes.com"
          leading={<Globe size={18} color={colors.textSecondary} />}
          accessibilityLabel={t('apimes.aboutScreen.website', 'APIMes website')}
          onPress={() => openLink(APIMES_STUDIO_WEBSITE_URL)}
        />
        <ListRow
          key="x"
          title="@apimesunion"
          leading={<XIcon size={18} />}
          accessibilityLabel={t('apimes.aboutScreen.x', 'APIMes on X')}
          onPress={() => openLink(APIMES_X_URL)}
        />
        <ListRow
          key="telegram"
          title="Telegram"
          leading={<Send size={18} color={colors.textSecondary} />}
          accessibilityLabel={t('apimes.aboutScreen.telegram', 'APIMes Telegram group')}
          onPress={() => openLink(APIMES_TELEGRAM_URL)}
        />
      </SettingsSection>

      {children}

      {/* Not a control to a screen reader: the taps only open the crash test. */}
      <Pressable accessible={false} onPress={onVersionPress}>
        <Text style={styles.versionText}>{versionLabel}</Text>
      </Pressable>
      {error && (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {t('settings.aboutScreen.openLinkFailed', 'Could not open the link. Try again.')}
        </Text>
      )}
    </SettingsScreen>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  brand: {
    alignItems: 'center',
    paddingVertical: spacing.xl
  },
  brandName: {
    ...type.pageTitle,
    color: colors.textPrimary,
    marginTop: spacing.sm
  },
  brandSub: {
    fontSize: 13,
    color: colors.textMuted,
    marginTop: spacing.xs
  },
  versionText: {
    marginTop: spacing.lg,
    textAlign: 'center',
    fontSize: typography.metaSize,
    color: colors.textMuted
  },
  errorText: {
    marginTop: spacing.sm,
    textAlign: 'center',
    fontSize: typography.metaSize,
    color: colors.statusRed
  }
}))
