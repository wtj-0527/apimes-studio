import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { ProviderBalanceRows } from '../../accounts/usage/ProviderBalanceRows'
import { UsageStatusNote } from '../../accounts/usage/UsageStatusNote'
import { resolveUsageWindowRows } from '../../accounts/usage/usage-window-rows'
import { pressFeedbackStyle } from '../../components/controls/press-feedback'
import { MobileAgentIcon } from '../../components/icons/MobileAgentIcon'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatTimeAgo } from '../../worktree/agent-lineage/agent-row-display'
import { ApimesUnifiedSeatSwitch } from './ApimesUnifiedSeatSwitch'
import type { HomeUsageCard } from './home-usage-cards'
import { mobileHomeUsageStylesSheet } from './mobile-home-usage-styles'
import { MobileHomeUsageMeter } from './MobileHomeUsageMeter'
import type { ApimesUnifiedSeatSwitch as SeatSwitch } from './use-apimes-unified-seat-switch'
import { getManagedAccountPrimaryLabel } from '../../../../src/shared/agent-accounts/managed-account-display-names'
import { getProviderDisplayName } from '../../../../src/shared/agent-usage/display/usage-provider-windows'

export function formatUpdatedLabel(
  updatedAt: number | null,
  now: number,
  t: Translate
): string | undefined {
  if (updatedAt == null) {
    return undefined
  }
  return now - updatedAt < 60_000
    ? t('home.usage.updatedJustNow', 'Updated just now')
    : t('home.usage.updatedAgo', 'Updated {{time}} ago', {
        time: formatTimeAgo(updatedAt, now, t)
      })
}

/** One account or Token Plan seat on the Usage tab: its meters, and for APIMes seats the 「通用 Key」 switch. */
export function UsageCard(props: {
  card: HomeUsageCard
  separated: boolean
  now: number
  reducedMotion: boolean
  onPress: () => void
  unifiedSeat?: SeatSwitch
}) {
  const styles = useThemedStyles(mobileHomeUsageStylesSheet)
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const [pressed, setPressed] = useState(false)
  const { card } = props
  const title = card.title
    ? card.title
    : !card.managedProvider
      ? getProviderDisplayName(card.provider)
      : card.email == null
        ? t('accounts.screen.default', 'System default')
        : getManagedAccountPrimaryLabel({ email: card.email, displayName: card.displayName })
  // A named card keeps its email on the second line, as desktop rows do; other providers carry their own update time.
  const subtitle = !card.managedProvider
    ? (formatUpdatedLabel(card.updatedAt, props.now, t) ?? null)
    : card.email == null
      ? t('accounts.screen.agentLogin', "Use the agent's own login")
      : title === card.email
        ? card.subtitle
        : [card.email, card.subtitle].filter(Boolean).join(' · ')
  const windows = card.metered
    ? resolveUsageWindowRows(card.limits, t, { showEmptyWindows: card.managedProvider })
    : []
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle, card.active ? t('home.usage.active', 'Active') : null]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint={t('home.usage.openComputerAccountsHint', 'Opens this computer’s accounts')}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={props.onPress}
    >
      <Animated.View
        style={[
          styles.card,
          props.separated && styles.cardSeparated,
          pressFeedbackStyle('surface', pressed, {
            fill: colors.translucentFill,
            reduceMotion: props.reducedMotion
          })
        ]}
      >
        <View style={styles.head}>
          <View style={styles.tile}>
            <MobileAgentIcon agentId={card.provider} size={16} />
          </View>
          <View style={styles.headText}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={styles.cardSubtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          {card.unifiedSeat && props.unifiedSeat ? (
            <ApimesUnifiedSeatSwitch
              seat={card.unifiedSeat}
              planName={title}
              control={props.unifiedSeat}
            />
          ) : null}
          {card.active ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{t('home.usage.active', 'Active')}</Text>
            </View>
          ) : null}
        </View>
        {windows.map((windowRow) => (
          <MobileHomeUsageMeter
            key={windowRow.key}
            label={windowRow.label}
            limits={card.limits}
            usageWindow={windowRow.window}
            fetching={card.fetching}
            wide={windowRow.wide}
            now={props.now}
            reducedMotion={props.reducedMotion}
          />
        ))}
        {windows.length === 0 && card.limits?.prepaidBalance ? (
          <ProviderBalanceRows balance={card.limits.prepaidBalance} />
        ) : null}
        {/* As on Accounts: a System default with no reading shows no error, only its hint. */}
        {card.limits?.error && (card.metered || !card.managedProvider) ? (
          <View style={styles.statusNote}>
            <UsageStatusNote limits={card.limits} />
          </View>
        ) : null}
      </Animated.View>
    </Pressable>
  )
}
