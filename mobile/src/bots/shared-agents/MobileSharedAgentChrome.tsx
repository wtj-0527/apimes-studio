// The top of a shared agent's page and the line it shows while its owner's computer is away.
import { Pressable, Text, View } from 'react-native'
import { ChevronLeft, CloudOff, Lock } from '../../components/icons/app-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { mobileBotAvatarSource } from '../host-bot-row-facts'
import type { SharedAgentPage } from './use-shared-agent-page'
import type { SharedBotHostView } from '../../../../src/shared/bots/shared-with-me/shared-bot-hosts'
import { NavBar } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileSharedChatMark } from '../sharing/MobileSharedChatMark'
import { MobileBotAvatar } from '../avatars/MobileBotAvatar'
import { RouteBadge } from '../../components/host-connection/RouteBadge'
import type { DesktopRoute } from '../../../../src/shared/apimes/desktop-remote'
import { StatusDot } from '../../components/feedback/StatusDot'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { MobileBotAvatarSource } from '../host-bot-row-facts'
import { shownOwnerName } from '../../../../src/shared/bots/sharing/shared-person-name'

export function MobileSharedAgentNavBar({
  name,
  avatar,
  shared,
  onBack,
  labeledBack = false,
  trailing,
  link,
  route
}: {
  name: string
  avatar: MobileBotAvatarSource
  /** Who shares it, beside the people mark. */
  shared?: string
  onBack: () => void
  /** "‹ Bots", where Back returns to the list; a chat's Back is the bare chevron. */
  labeledBack?: boolean
  trailing?: React.ReactNode
  /** The dot beside the subtitle: whether the agent's host is reachable now. */
  link?: ConnectionState
  /** How its host is reached now, as any computer's route shows; it takes the dot's place. */
  route?: DesktopRoute
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  return (
    <NavBar
      leading={
        labeledBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bots.shared.back', 'Back to bots')}
            hitSlop={8}
            onPress={onBack}
            style={styles.back}
          >
            <ChevronLeft size={24} color={colors.accentBlue} />
            <Text style={styles.backText}>{t('bots.shared.backLabel', 'Bots')}</Text>
          </Pressable>
        ) : (
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('bots.shared.back', 'Back to bots')}
            onPress={onBack}
          />
        )
      }
      trailing={trailing}
      center={
        <View style={styles.center}>
          <View style={styles.titleRow}>
            <MobileBotAvatar avatar={avatar} size={20} />
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
              {name}
            </Text>
          </View>
          {shared ? (
            <View style={styles.titleRow}>
              {route ? (
                <RouteBadge iconOnly status={route === 'peer' ? 'p2p' : route} />
              ) : link ? (
                <StatusDot state={link} />
              ) : null}
              <MobileSharedChatMark label={shared} />
            </View>
          ) : null}
        </View>
      }
    />
  )
}

/** What the agent's pages say while its owner's computer is away: that messages wait only when the
 *  view says it holds them (the held-send switch applies there). */
export function sharedAgentOfflineText(
  t: ReturnType<typeof useMobileTranslation>,
  view: Pick<SharedBotHostView, 'ownerName' | 'holds'>
): string {
  return view.holds
    ? t(
        'bots.shared.offline',
        '{{owner}}’s computer is offline. Messages wait and send when it’s back.',
        { owner: shownOwnerName(view.ownerName, t) }
      )
    : t('bots.shared.reconnecting', 'Reconnecting to {{owner}}’s computer…', {
        owner: shownOwnerName(view.ownerName, t)
      })
}

/** Said on the agent's page while its owner's computer is away. */
export function MobileSharedAgentOfflineLine({
  view
}: {
  view: Pick<SharedBotHostView, 'ownerName' | 'holds'>
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  return (
    <View style={styles.offline}>
      <CloudOff size={15} color={colors.textMuted} />
      <Text style={styles.offlineText}>{sharedAgentOfflineText(t, view)}</Text>
    </View>
  )
}

/** Before the phone has read its shared agents, and once this one is no longer shared with it. */
export function MobileSharedAgentUnavailable({
  page,
  onBack
}: {
  page: Exclude<SharedAgentPage, { kind: 'agent' }>
  onBack: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const insets = useSafeAreaInsets()
  const last = page.kind === 'removed' ? page.last : null
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {last ? (
        <MobileSharedAgentNavBar
          name={last.botName}
          labeledBack
          avatar={mobileBotAvatarSource(
            page.kind === 'removed' && page.bot
              ? page.bot
              : { id: last.botId, name: last.botName, avatar: null }
          )}
          onBack={onBack}
        />
      ) : null}
      {page.kind === 'loading' ? (
        <MobileStateView loading title={t('common.loading', 'Loading…')} />
      ) : (
        <MobileStateView
          icon={Lock}
          title={
            last
              ? t('bots.shared.removedTitle', 'You no longer have access to {{name}}', {
                  name: last.botName
                })
              : t('bots.shared.removedTitleUnnamed', 'You no longer have access to this bot')
          }
          message={
            last
              ? t('bots.shared.removedBody', '{{owner}} stopped sharing it with you.', {
                  owner: shownOwnerName(last.ownerName, t)
                })
              : undefined
          }
          action={{ label: t('bots.shared.backToBots', 'Back to bots'), onPress: onBack }}
        />
      )}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bgBase },
  center: { alignItems: 'center', maxWidth: '100%' },
  back: { flexDirection: 'row', alignItems: 'center', marginLeft: -spacing.xs },
  backText: { fontSize: 17, color: colors.accentBlue },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  title: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  offline: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm
  },
  offlineText: { flex: 1, fontSize: typography.metaSize, color: colors.textSecondary }
}))
