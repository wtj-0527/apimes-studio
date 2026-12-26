// The Items page's bar: Back (Close, docked), the bot's name and "agent · computer", the Needs you only
// toggle (on Items) and the gear for settings, then the tabs with Items' Needs you count.
import { Pressable, Text, type Animated } from 'react-native'
import {
  ChevronLeft,
  Check,
  MessageCircleQuestion,
  Settings,
  X
} from '../../components/icons/app-icons'
import { MobileSegmentedControl } from '../../components/controls/MobileSegmentedControl'
import { NavBar } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { triggerSelection } from '../../platform/haptics/haptics'
import { layout, spacing, radii, type, pressedStyle } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileBotNeedsYouCount } from '../MobileBotRowBadges'

export type PanelTab = 'items' | 'chats' | 'files'

export function MobileBotPanelHeader(props: {
  name: string
  sub: string
  docked: boolean
  onBack: () => void
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  needsYou: number
  /** Items show only what needs you. */
  needsYouOnly: boolean
  onNeedsYouOnly: () => void
  onSettings: () => void
  dividerOpacity?: Animated.AnimatedInterpolation<number>
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { needsYou, needsYouOnly } = props
  const FilterIcon = needsYouOnly ? Check : MessageCircleQuestion
  const label = t('bots.items.filter.needsYou', 'Needs you only')
  const tint = needsYouOnly ? colors.bgBase : colors.textPrimary
  const segments = [
    {
      value: 'items' as const,
      label: t('bots.items.tab', 'Items'),
      ...(needsYou > 0
        ? {
            accessibilityLabel: t('bots.panel.itemsNeedYou', 'Items, {{count}} need you', {
              count: needsYou
            }),
            trailing: <MobileBotNeedsYouCount count={needsYou} />
          }
        : {})
    },
    { value: 'chats' as const, label: t('bots.panel.chats', 'Chats') },
    { value: 'files' as const, label: t('bots.panel.files', 'Files') }
  ]
  return (
    <NavBar
      startAligned
      leading={
        props.docked ? (
          <NavBarButton
            icon={X}
            accessibilityLabel={t('components.sheetHeader.close', 'Close')}
            onPress={props.onBack}
          />
        ) : (
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('common.back', 'Back')}
            onPress={props.onBack}
          />
        )
      }
      grouped
      dividerOpacity={props.dividerOpacity}
      style={styles.bar}
      title={props.name}
      subtitle={props.sub}
      trailing={
        <>
          {props.tab === 'items' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: needsYouOnly }}
              accessibilityLabel={label}
              hitSlop={spacing.xs}
              style={({ pressed }) => [
                styles.filter,
                needsYouOnly && styles.selected,
                pressed && pressedStyle
              ]}
              onPress={() => {
                triggerSelection()
                props.onNeedsYouOnly()
              }}
            >
              <FilterIcon size={16} color={tint} />
              <Text numberOfLines={1} style={[styles.label, { color: tint }]}>
                {label}
              </Text>
            </Pressable>
          ) : null}
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('bots.sheet.settings', 'Settings')}
            onPress={props.onSettings}
          />
        </>
      }
      accessory={
        <MobileSegmentedControl
          segments={segments}
          selected={props.tab}
          onSelect={props.onTab}
          scrollWhenCrowded
          onSheet
          tabs
          style={styles.segmented}
          testIDPrefix="bot-panel-tab-"
        />
      }
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    minHeight: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.translucentFill,
    flexShrink: 1
  },
  selected: { backgroundColor: colors.surfaceBright },
  label: { ...type.buttonCompact, flexShrink: 1 },
  bar: { backgroundColor: colors.sheetSurface },
  // NavBar's accessory slot already pads bottom by spacing.sm.
  segmented: { marginHorizontal: layout.groupInset, marginTop: spacing.sm }
}))
