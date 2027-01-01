import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronRight } from '../icons/app-icons'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

export type SessionRowWorkers = {
  label: string
  /** What of them waits on the reader, after the label in the question's colour. */
  needYou: string | null
  open: boolean
  onToggle: () => void
}

/** A session's or a bot chat's text beside its state: the name and its mark, one line with the age at
 *  its end, then its workers. With neither line nor workers the name sits in the middle. */
export function SessionRowText({
  title,
  heavy,
  badge,
  mark,
  line,
  aside,
  workers,
  faded = false
}: {
  title: ReactNode
  /** Unread and needs-you rows stand a little heavier than settled ones. */
  heavy: boolean
  /** A word right after the name, e.g. New. */
  badge?: ReactNode
  mark: ReactNode
  /** `SessionRowLine`s, joined on one line. */
  line: ReactNode
  /** The age as words, or what stands in its place. */
  aside: ReactNode
  workers: SessionRowWorkers | null
  faded?: boolean
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const name = (
    <Text style={[styles.title, heavy && styles.titleHeavy]} numberOfLines={1}>
      {title}
    </Text>
  )
  const end =
    typeof aside === 'string' ? aside ? <Text style={styles.age}>{aside}</Text> : null : aside
  if (!line && !workers) {
    return (
      <View style={[styles.text, styles.lone, faded && styles.faded]}>
        {name}
        {badge}
        <View style={styles.side}>
          {mark}
          {end}
        </View>
      </View>
    )
  }
  return (
    <View style={[styles.text, faded && styles.faded]}>
      <View style={styles.titleLine}>
        {name}
        {badge}
        {mark}
      </View>
      {line || end ? (
        <View style={styles.line}>
          {line}
          {end}
        </View>
      ) : null}
      {workers ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: workers.open }}
          hitSlop={WORKERS_HIT_SLOP}
          onPress={(event) => {
            event.stopPropagation()
            workers.onToggle()
          }}
          style={({ pressed }) => [styles.workers, pressed && styles.workersPressed]}
        >
          <Text style={styles.workersText} numberOfLines={1}>
            {workers.label}
            {workers.needYou ? (
              <>
                {' · '}
                <Text style={styles.needYou}>{workers.needYou}</Text>
              </>
            ) : null}
          </Text>
          {workers.open ? (
            <ChevronDown size={13} color={colors.textMuted} />
          ) : (
            <ChevronRight size={13} color={colors.textMuted} />
          )}
        </Pressable>
      ) : null}
    </View>
  )
}

/** One part of the line under the name; a capped one stops well short of the age, and a firm one
 *  keeps its words while the part before it shortens. */
export function SessionRowLine({
  text,
  capped = false,
  firm = false
}: {
  text: string
  capped?: boolean
  firm?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Text
      style={[styles.where, capped && styles.whereCapped, firm && styles.whereFirm]}
      numberOfLines={1}
    >
      {text}
    </Text>
  )
}

const WORKERS_HIT_SLOP = { top: 6, bottom: 8, left: 0, right: 24 } as const

const stylesSheet = themedStyleSheet((colors) => ({
  text: {
    flex: 1,
    minWidth: 0,
    paddingTop: 9,
    paddingBottom: 11,
    paddingRight: spacing.lg,
    gap: 1
  },
  faded: { opacity: 0.45 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 21 },
  title: {
    ...type.rowTitle,
    flex: 1,
    minWidth: 0,
    fontWeight: '400',
    color: colors.textPrimary
  },
  titleHeavy: { fontWeight: '500' },
  lone: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  side: { alignItems: 'flex-end', gap: 1 },
  line: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  where: { ...type.rowSubtitle, flexShrink: 1, minWidth: 0, color: colors.textMuted },
  whereCapped: { maxWidth: '80%' },
  whereFirm: { flexShrink: 0, maxWidth: '34%' },
  age: {
    ...type.meta,
    marginLeft: 'auto',
    paddingLeft: spacing.sm,
    flexShrink: 0,
    color: colors.textMuted
  },
  workers: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 2
  },
  workersPressed: { opacity: 0.6 },
  workersText: { ...type.rowSubtitle, flexShrink: 1, color: colors.textMuted },
  needYou: { color: colors.agentQuestionText }
}))
