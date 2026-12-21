import { Text, View } from 'react-native'
import { MessageSquare, SquareTerminal } from '../components/icons/app-icons'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, spacing, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

/**
 * APIMes Studio: side-by-side samples of the two session views so the choice
 * below is visible before it is made (the upstream page showed one chat icon
 * for both). Decorative; the captions carry the explanation.
 */
export function SessionViewOnboardingPreview() {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const ask = t('onboarding.sessionViewPreview.sampleAsk', 'Fix the login bug')
  const reply = t('onboarding.sessionViewPreview.sampleReply', 'Done: 2 files changed, tests pass.')

  return (
    <View style={styles.row}>
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <MessageSquare size={14} color={colors.textPrimary} />
          <Text style={styles.cardTitle}>
            {t('onboarding.sessionViewPreview.chatTitle', 'Chat')}
          </Text>
        </View>
        <View style={[styles.sample, styles.chatSample]}>
          <View style={styles.userBubble}>
            <Text style={styles.bubbleText} numberOfLines={2}>
              {ask}
            </Text>
          </View>
          <View style={styles.agentBubble}>
            <Text style={styles.bubbleText} numberOfLines={3}>
              {reply}
            </Text>
          </View>
        </View>
        <Text style={styles.caption}>
          {t(
            'onboarding.sessionViewPreview.chatCaption',
            'Claude Code, Codex and others as chat bubbles; type to send.'
          )}
        </Text>
      </View>
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <SquareTerminal size={14} color={colors.textPrimary} />
          <Text style={styles.cardTitle}>
            {t('onboarding.sessionViewPreview.terminalTitle', 'Terminal')}
          </Text>
        </View>
        <View style={[styles.sample, styles.terminalSample]}>
          <Text style={styles.terminalText} numberOfLines={1}>
            {'> '}
            {ask}
          </Text>
          <Text style={[styles.terminalText, styles.terminalMuted]} numberOfLines={1}>
            {t('onboarding.sessionViewPreview.sampleEdit', '● Edit src/login.ts')}
          </Text>
          <Text style={[styles.terminalText, styles.terminalMuted]} numberOfLines={1}>
            {t('onboarding.sessionViewPreview.sampleTests', '✓ 12 tests passed')}
          </Text>
        </View>
        <Text style={styles.caption}>
          {t(
            'onboarding.sessionViewPreview.terminalCaption',
            'The same screen as the terminal on your computer, keys included.'
          )}
        </Text>
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.xl
  },
  card: {
    flex: 1,
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel,
    padding: spacing.md,
    gap: spacing.sm
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsm
  },
  cardTitle: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '600'
  },
  sample: {
    height: 92,
    borderRadius: radii.control,
    padding: spacing.sm,
    overflow: 'hidden'
  },
  chatSample: {
    backgroundColor: colors.chatCanvas,
    gap: spacing.xsm
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    borderRadius: radii.control,
    backgroundColor: colors.chatUserSurface,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs
  },
  agentBubble: {
    alignSelf: 'flex-start',
    maxWidth: '95%',
    paddingHorizontal: spacing.xs
  },
  bubbleText: {
    color: colors.chatForegroundStrong,
    fontSize: typography.metaSize,
    lineHeight: 16
  },
  terminalSample: {
    backgroundColor: colors.editorSurface,
    gap: spacing.xs
  },
  terminalText: {
    color: colors.textPrimary,
    fontFamily: typography.monoFamily,
    fontSize: 11,
    lineHeight: 15
  },
  terminalMuted: {
    color: colors.textSecondary
  },
  caption: {
    color: colors.textSecondary,
    fontSize: typography.metaSize,
    lineHeight: 17
  }
}))
