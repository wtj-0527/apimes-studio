import { Download } from '../components/icons/app-icons'
import { useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApimesStudioLogo } from '../components/icons/ApimesStudioLogo'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../layout/responsive-layout'
import { useBackClaim } from '../navigation/use-back-claim'
import { openExternalLink } from '../platform/external-links/external-link'
import { openNewAppDownload } from '../app-move/new-app-download'
import { feedback, radii, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { APIMES_STUDIO_MOBILE_DOWNLOAD_URL } from '../../../src/shared/apimes/apimes-studio-downloads'
import { apimesVersionPolicy, installedAppVersion } from './app-update-runtime'
import { useRequiredMinimum } from './apimes-version-policy'

/** APIMes fork layer: full-screen and blocking while APIMes requires a newer app; Back never
 *  dismisses it. Android downloads the newest APK; iOS opens the download page. */
export function AppUpdateRequiredScreen() {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const insets = useSafeAreaInsets()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const minimum = useRequiredMinimum(apimesVersionPolicy)
  const [downloading, setDownloading] = useState(false)
  useEffect(() => apimesVersionPolicy.start(), [])
  useBackClaim(minimum === null ? null : () => true)
  if (minimum === null) {
    return null
  }

  const download = () => {
    if (Platform.OS !== 'android') {
      openExternalLink(APIMES_STUDIO_MOBILE_DOWNLOAD_URL)
      return
    }
    setDownloading(true)
    void openNewAppDownload().finally(() => setDownloading(false))
  }
  const column = isWideLayout && {
    maxWidth: contentMaxWidth,
    width: '100%' as const,
    alignSelf: 'center' as const
  }
  return (
    <View
      testID="app-update-required"
      style={[
        styles.root,
        {
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right
        }
      ]}
      accessibilityViewIsModal
    >
      <ScrollView contentContainerStyle={[styles.scroll, column]}>
        <View style={styles.hero}>
          <ApimesStudioLogo size={44} />
          <Text style={styles.title} accessibilityRole="header">
            {t('apimes.updateRequired.title', 'Update APIMes to continue')}
          </Text>
          <Text style={styles.body}>
            {t(
              'apimes.updateRequired.description',
              'APIMes no longer serves this version. Install {{min}} or newer to keep using the app; your agents and chats stay on your computer.',
              { min: minimum }
            )}
          </Text>
          {installedAppVersion ? (
            <Text style={styles.finePrint}>
              {t('apimes.updateRequired.current', 'This app: {{version}}', {
                version: installedAppVersion
              })}
            </Text>
          ) : null}
        </View>
      </ScrollView>
      <View style={[styles.actions, column]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: downloading }}
          disabled={downloading}
          style={({ pressed }) => [
            styles.cta,
            pressed && styles.pressed,
            downloading && styles.disabled
          ]}
          onPress={download}
        >
          <Download size={18} color={colors.onAccent} strokeWidth={2.2} />
          <Text style={styles.ctaLabel}>
            {t('apimes.updateRequired.download', 'Download the new version')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          onPress={() => void apimesVersionPolicy.check()}
        >
          <Text style={styles.secondaryLabel}>
            {t('apimes.updateRequired.recheck', 'Check again')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.bgBase },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl
  },
  hero: { alignItems: 'center', paddingHorizontal: spacing.sm },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: 20,
    marginBottom: 10
  },
  body: { fontSize: 17, lineHeight: 24, color: colors.textSecondary, textAlign: 'center' },
  finePrint: {
    marginTop: spacing.md,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textMuted,
    textAlign: 'center'
  },
  actions: {
    gap: spacing.xs,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: 18
  },
  cta: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radii.control,
    backgroundColor: colors.accentBlue
  },
  ctaLabel: { fontSize: 16, fontWeight: '600', color: colors.onAccent },
  secondary: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  secondaryLabel: { fontSize: 16, fontWeight: '500', color: colors.textSecondary },
  pressed: { opacity: feedback.pressedOpacity },
  disabled: { opacity: feedback.disabledOpacity }
}))
