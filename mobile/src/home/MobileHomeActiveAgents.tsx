import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useWindowDimensions, View } from 'react-native'
import type { HomeThread } from './home-threads'
import { SharedHomeChatRow } from './bots/SharedHomeChatRow'
import { MobileAgentListRow, type AgentListRowHandlers } from '../agents/MobileAgentListRows'
import { ArrivalFade } from '../components/motion/ArrivalFade'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { HostProfile } from '../host-catalog/host-profile'
import { useReduceMotion } from '../platform/accessibility/use-reduced-motion'
import { useThemedStyles } from '../theme/themed-styles'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import { recordFeedPreviewLayout } from './feed-preview-layout'
import { homeListStylesSheet } from './home-list-styles'
import { ACTIVE_ROWS_SHOWN, RECENT_ROWS_SHOWN } from './home-threads'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { useHeldListOrder, type ListOrderHold } from './tabs/use-list-order-hold'

type ThreadsSectionProps = {
  handlers: AgentListRowHandlers
  rows: readonly HomeThread[]
  hosts: readonly HostProfile[]
  nameDesktop: boolean
  holdOrder: ListOrderHold
  /** No section sits above it. */
  first: boolean
  /** A connected computer's first read is still out, or a dialing one is still in its grace. */
  pending: boolean
  /** Some computer answered, so the rows' shape is worth keeping for the next launch. */
  answered: boolean
  /** Fills the rows not in yet while pending; null when none are expected. */
  placeholder: ReactNode
  onSeeAll: () => void
}

/** Home's chats at work. Gone when nothing runs. */
export function MobileHomeActiveAgents(props: ThreadsSectionProps) {
  const t = useMobileTranslation()
  return (
    <ThreadsSection
      {...props}
      kind="active"
      title={t('home.activeAgents.heading', 'In progress')}
      count={props.rows.length}
    />
  )
}

/** The chats that moved last, less those already listed above. */
export function MobileHomeRecentChats(props: ThreadsSectionProps) {
  const t = useMobileTranslation()
  return (
    <ThreadsSection
      {...props}
      kind="recent"
      title={t('home.recentChats.heading', 'Recent chats')}
    />
  )
}

const ROWS_SHOWN = { active: ACTIVE_ROWS_SHOWN, recent: RECENT_ROWS_SHOWN } as const
const ignoreToggle = () => {}
const rowKey = (row: HomeThread) => row.key

/**
 * A short list of chats. While a computer's first read is out, placeholders keep the room its rows took
 * last time; once the reads are in it shows the rows, or nothing. A computer still dialing after the
 * others have answered and a short grace has passed doesn't hold the room: its rows join when they arrive.
 */
const ThreadsSection = memo(function ThreadsSection(
  props: ThreadsSectionProps & { kind: keyof typeof ROWS_SHOWN; title: string; count?: number }
) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(homeListStylesSheet)
  const reduceMotion = useReduceMotion()
  const { width, fontScale } = useWindowDimensions()
  const { kind, pending, answered } = props
  const shown = useHeldListOrder(props.rows, rowKey, props.holdOrder).slice(0, ROWS_SHOWN[kind])
  // Rows that land in a placeholder's room fade in; rows Home already had at launch just draw.
  const [arriving] = useState(props.rows.length === 0 && pending)
  const shownCount = shown.length
  const shownKeys = JSON.stringify(shown.map(rowKey))
  const { keys, heights, onRowLayout } = useShownRowHeights(shownKeys)
  useEffect(() => {
    if (pending || !answered || keys !== shownKeys) {
      return
    }
    recordFeedPreviewLayout({ [kind]: { count: shownCount, heights, width, fontScale } })
  }, [kind, pending, answered, keys, heights, shownKeys, shownCount, width, fontScale])
  const placeholder = pending ? props.placeholder : null
  if (shownCount === 0 && !placeholder) {
    return null
  }
  const seeAll = t('home.replies.seeAll', 'See all')
  return (
    <>
      <MobileHomeSectionHeading
        flush
        title={props.title}
        count={pending ? undefined : props.count}
        aside={seeAll}
        asideAccessibilityLabel={`${props.title}, ${seeAll}`}
        onAsidePress={props.onSeeAll}
        first={props.first}
      />
      {shownCount === 0 ? (
        placeholder
      ) : (
        <View style={styles.group}>
          <ArrivalFade animate={arriving && !reduceMotion}>
            {shown.map((row, index) => (
              <Fragment key={row.key}>
                {index > 0 ? <View style={styles.separator} /> : null}
                <View onLayout={(event) => onRowLayout(row.key, event.nativeEvent.layout.height)}>
                  {'chat' in row ? (
                    <SharedHomeChatRow row={row} />
                  ) : (
                    <MobileAgentListRow
                      row={row}
                      host={props.hosts.find((host) => host.id === row.hostId) ?? null}
                      footer="workspace"
                      nameDesktop={props.nameDesktop}
                      handlers={props.handlers}
                      simple
                      staleStateEmpty
                      lastSaid
                      onToggleWorkers={ignoreToggle}
                    />
                  )}
                </View>
              </Fragment>
            ))}
          </ArrivalFade>
          {placeholder}
        </View>
      )}
    </>
  )
}, areSectionPropsEqual)

type ShownHeights = { keys: string; heights: readonly number[] }

/** The shown rows' drawn heights in order, committed only once every current row has one. */
function useShownRowHeights(shownKeys: string) {
  const order = useRef<readonly string[]>([])
  const heights = useRef(new Map<string, number>())
  const [measured, setMeasured] = useState<ShownHeights>({ keys: '', heights: [] })
  const commit = useCallback(() => {
    const all: number[] = []
    for (const key of order.current) {
      const height = heights.current.get(key)
      if (height === undefined) {
        return
      }
      all.push(height)
    }
    const keys = JSON.stringify(order.current)
    setMeasured((previous) =>
      previous.keys === keys && areStructurallyEqual(previous.heights, all)
        ? previous
        : { keys, heights: all }
    )
  }, [])
  useLayoutEffect(() => {
    const keys: string[] = JSON.parse(shownKeys)
    order.current = keys
    for (const key of heights.current.keys()) {
      if (!keys.includes(key)) {
        heights.current.delete(key)
      }
    }
    commit()
  }, [shownKeys, commit])
  // A hidden tab lays out at zero; that is not a height to keep.
  const onRowLayout = useCallback(
    (key: string, height: number) => {
      if (height > 0 && heights.current.get(key) !== height) {
        heights.current.set(key, height)
        commit()
      }
    },
    [commit]
  )
  return { ...measured, onRowLayout }
}

// The placeholder is drawn by Feed per render; it is memoized there, so compare it by identity.
function areSectionPropsEqual<P extends ThreadsSectionProps>(previous: P, next: P): boolean {
  const { placeholder: previousPlaceholder, ...previousRest } = previous
  const { placeholder: nextPlaceholder, ...nextRest } = next
  return previousPlaceholder === nextPlaceholder && areStructurallyEqual(previousRest, nextRest)
}
