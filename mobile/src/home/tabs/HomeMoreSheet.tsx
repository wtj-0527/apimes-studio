import { Lock, RotateCcw, SlidersHorizontal } from '../../components/icons/app-icons'
import { memo, useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { Alert, ScrollView, Text, View } from 'react-native'
import Animated, {
  useAnimatedRef,
  useAnimatedScrollHandler,
  useSharedValue
} from 'react-native-reanimated'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { LIST_LEADING_INSET, ListGroup, ListRow } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { DragReorderList } from '../../components/reorder/DragReorderList'
import { setDragReorderScrollEnabled } from '../../components/reorder/drag-reorder-scroll-lock'
import { translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { HOME_TAB_ICONS } from './home-tab-icons'
import {
  HOME_BAR_SLOTS,
  HOME_DESTINATIONS,
  isDefaultHomeTabOrder,
  setHomeTabOrder,
  withListedOrder,
  type HomeDestinationId
} from './home-tab-order'
import type { HomeBarItemId, HomeTabId } from './home-tabs'
import {
  homeTabBadge,
  MobileHomeTabBar,
  useHomeTabLabels,
  type HomeTabBadges
} from './MobileHomeTabBar'

// The row that splits the list: what sits above it has a slot in the bar.
const IN_MORE = 'in-more'
type Entry = HomeDestinationId | typeof IN_MORE

const entryKey = (entry: Entry) => entry
const isDestinationEntry = (entry: Entry): entry is HomeDestinationId => entry !== IN_MORE

function saveOrder(order: readonly HomeDestinationId[]) {
  setHomeTabOrder(order, () => {
    Alert.alert(
      translate('home.more.saveFailed', 'Could not save tab order. Previous order restored.')
    )
  })
}

type OpenItem = (id: HomeBarItemId) => void
type SheetProps = {
  order: readonly HomeDestinationId[]
  active: HomeTabId
  bottomInset: number
  badges: HomeTabBadges
  /** Artifacts is listed only while a computer offers it or it holds a slot in the bar. */
  showArtifacts: boolean
  onOpen: OpenItem
  onClose: () => void
}

/** What has no slot in the bar, each a tap away; arranging the bar is a page of its own behind them. */
export function HomeMoreSheet({
  visible,
  order,
  active,
  bottomInset,
  badges,
  showArtifacts,
  onOpen,
  onClose,
  onAfterClose,
  onRailPreview
}: SheetProps & {
  visible: boolean
  onAfterClose: () => void
  /** Set while Home's tabs stand in the side strip, in view beside the sheet: they follow the drag there. */
  onRailPreview: ((order: readonly HomeDestinationId[] | null) => void) | null
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  // Keep badge updates and late availability replies from rebuilding gestures mid-drag.
  const [frozen, setFrozen] = useState<Pick<SheetProps, 'badges' | 'showArtifacts'> | null>(null)
  const [arranging, setArranging] = useState(false)
  const previewRef = useRef<PreviewHandle>(null)
  const previewBelow = useCallback((next: readonly HomeDestinationId[] | null) => {
    previewRef.current?.show(next)
  }, [])
  return (
    <BottomDrawer
      visible={visible}
      onClose={onClose}
      onAfterClose={() => {
        setFrozen(null)
        setArranging(false)
        onAfterClose()
      }}
      contentScrollable={false}
      dragContentToDismiss={!arranging}
      footer={
        onRailPreview || !arranging ? undefined : (
          <PreviewTabBar
            ref={previewRef}
            order={order}
            active={active}
            bottomInset={bottomInset}
            badges={badges}
            onOpen={onOpen}
          />
        )
      }
    >
      <View style={styles.shrink}>
        {arranging ? (
          <>
            <SheetHeader
              title={t('home.more.arrange', 'Arrange tab bar')}
              onBack={{ label: t('common.back', 'Back'), onPress: () => setArranging(false) }}
              trailing={{ label: t('common.done', 'Done'), onPress: onClose }}
            />
            <DestinationList
              order={order}
              active={active}
              badges={frozen?.badges ?? badges}
              showArtifacts={frozen?.showArtifacts ?? showArtifacts}
              onFreeze={setFrozen}
              onPreview={onRailPreview ?? previewBelow}
            />
          </>
        ) : (
          <>
            <SheetHeader title={t('home.tabs.more', 'More')} onClose={onClose} />
            <MoreList
              order={order}
              active={active}
              badges={badges}
              showArtifacts={showArtifacts}
              onOpen={onOpen}
              onArrange={() => setArranging(true)}
            />
          </>
        )}
      </View>
    </BottomDrawer>
  )
}

function MoreList({
  order,
  active,
  badges,
  showArtifacts,
  onOpen,
  onArrange
}: Pick<SheetProps, 'order' | 'active' | 'badges' | 'showArtifacts' | 'onOpen'> & {
  onArrange: () => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const labels = useHomeTabLabels()
  const inMore = order.slice(HOME_BAR_SLOTS).filter((id) => id !== 'artifacts' || showArtifacts)
  return (
    <ScrollView style={styles.shrink} contentContainerStyle={styles.content}>
      <ListGroup separatorInset={LIST_LEADING_INSET}>
        {inMore.map((id) => {
          const Icon = HOME_TAB_ICONS[id]
          const badge = homeTabBadge(id, order, badges)
          return (
            <ListRow
              key={id}
              title={labels[id]}
              leading={<Icon size={22} color={colors.textPrimary} active={id === active} />}
              value={badge > 0 ? String(badge) : undefined}
              navigates
              onPress={() => onOpen(id)}
            />
          )
        })}
      </ListGroup>
      <ListGroup>
        <ListRow
          title={t('home.more.arrange', 'Arrange tab bar')}
          leading={<SlidersHorizontal size={22} color={colors.textPrimary} />}
          navigates
          onPress={onArrange}
        />
      </ListGroup>
    </ScrollView>
  )
}

// Memoized: Home redraws as agents report, and a rerender during a drag can cancel it.
const DestinationList = memo(function DestinationList({
  order,
  active,
  badges,
  showArtifacts,
  onPreview,
  onFreeze
}: Pick<SheetProps, 'order' | 'active' | 'badges' | 'showArtifacts'> & {
  onFreeze: (snapshot: Pick<SheetProps, 'badges' | 'showArtifacts'> | null) => void
  onPreview: (order: readonly HomeDestinationId[] | null) => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const labels = useHomeTabLabels()
  const scrollRef = useAnimatedRef<Animated.ScrollView>()
  const scrollOffsetY = useSharedValue(0)
  const scrollContentHeight = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffsetY.value = event.contentOffset.y
  })
  const entries = useMemo<Entry[]>(() => {
    const listed = order.filter((id) => id !== 'artifacts' || showArtifacts)
    return [...listed.slice(0, HOME_BAR_SLOTS), IN_MORE, ...listed.slice(HOME_BAR_SLOTS)]
  }, [order, showArtifacts])
  const orderOf = (keys: readonly string[]) => {
    const byKey = new Map<string, Entry>(entries.map((entry) => [entry, entry]))
    const listed = keys.flatMap((key) => byKey.get(key) ?? []).filter(isDestinationEntry)
    return withListedOrder(order, listed)
  }
  const onDragActiveChange = useCallback(
    (dragging: boolean) => {
      onFreeze(dragging ? { badges, showArtifacts } : null)
      setDragReorderScrollEnabled(scrollRef, !dragging)
      if (!dragging) {
        onPreview(null)
      }
    },
    [scrollRef, onPreview, onFreeze, badges, showArtifacts]
  )
  const row = (id: HomeBarItemId, locked = false) => {
    const Icon = HOME_TAB_ICONS[id]
    const badge = homeTabBadge(id, order, badges)
    return (
      <ListRow
        key={id}
        title={labels[id]}
        leading={<Icon size={22} color={colors.textPrimary} active={id === active} />}
        value={
          locked
            ? t('home.more.alwaysFirst', 'Always first')
            : badge > 0
              ? String(badge)
              : undefined
        }
        accessory={
          locked ? (
            <View style={styles.lock}>
              <Lock size={15} color={colors.textMuted} />
            </View>
          ) : undefined
        }
      />
    )
  }
  return (
    <Animated.ScrollView
      ref={scrollRef}
      style={styles.shrink}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={16}
      onContentSizeChange={(_width, height) => {
        scrollContentHeight.value = height
      }}
    >
      <Text style={styles.explainer}>
        {t(
          'home.more.reorderExplainerHomeFixed',
          '{{home}} stays in your tab bar. Drag to reorder: the first {{slots}} after {{home}} show there too.',
          { home: labels.feed, slots: HOME_BAR_SLOTS }
        )}
      </Text>
      <ListGroup separatorInset={LIST_LEADING_INSET}>
        {row('feed', true)}
        <DragReorderList
          items={entries}
          itemKey={entryKey}
          canMove={isDestinationEntry}
          fixedRowsHoldSlots
          separatorInset={LIST_LEADING_INSET}
          scrollRef={scrollRef}
          scrollOffsetY={scrollOffsetY}
          scrollContentHeight={scrollContentHeight}
          onDragActiveChange={onDragActiveChange}
          onDragOrderChange={(keys) => onPreview(orderOf(keys))}
          onReorder={(keys) => saveOrder(orderOf(keys))}
          renderRow={(entry) =>
            entry === IN_MORE ? (
              <View style={styles.split}>
                <Text style={styles.splitLabel} accessibilityRole="header">
                  {t('home.more.inMore', 'In More')}
                </Text>
              </View>
            ) : (
              row(entry)
            )
          }
        />
      </ListGroup>
      {isDefaultHomeTabOrder(order) ? null : (
        <ListGroup>
          <ListRow
            title={t('home.more.resetOrder', 'Reset')}
            accent
            leading={<RotateCcw size={22} color={colors.accentBlue} />}
            onPress={() => saveOrder(HOME_DESTINATIONS)}
          />
        </ListGroup>
      )}
    </Animated.ScrollView>
  )
})

type PreviewHandle = { show: (order: readonly HomeDestinationId[] | null) => void }

/** The bar drawn where Home's own sits under the sheet, following a row as it is dragged. */
function PreviewTabBar({
  ref,
  order,
  active,
  bottomInset,
  badges,
  onOpen
}: Pick<SheetProps, 'order' | 'active' | 'bottomInset' | 'badges' | 'onOpen'> & {
  ref: Ref<PreviewHandle>
}) {
  const [dragged, setDragged] = useState<readonly HomeDestinationId[] | null>(null)
  useImperativeHandle(ref, () => ({ show: setDragged }), [])
  return (
    <MobileHomeTabBar
      order={dragged ?? order}
      active={active}
      bottomInset={bottomInset}
      badges={badges}
      onSelect={onOpen}
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  shrink: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  content: { gap: spacing.md, paddingBottom: spacing.lg },
  explainer: { ...type.sectionHeader, color: colors.textSecondary, textAlign: 'center' },
  // Lines up with the grips below it.
  lock: { width: 18, alignItems: 'center' },
  split: {
    backgroundColor: colors.sheetSurface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xsm
  },
  splitLabel: { ...type.sectionHeader, color: colors.textSecondary }
}))
