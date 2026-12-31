import { diffLines } from 'diff'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { ChatFileWords } from '../../../../src/shared/native-chat/chat-files/chat-file-words'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { MobileLoadErrorState, MobileStateView } from '../../components/feedback/MobileStateView'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { codeFontFamily } from '../../theme/mobile-code-font'
import {
  hitTarget,
  layout,
  pressedStyle,
  radii,
  spacing,
  typography
} from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

const AROUND = 2
const MAX_ROWS = 2_000
const MAX_CHANGES = 4_000

type Row = { sign: '−' | '+' | ' ' | '⋯'; text: string }
type NumberedRow = Row & { line: number }

type Props = {
  mine: string
  words: ChatFileWords
  readLatest: () => Promise<string>
  actions: readonly { label: string; onPress: () => void }[]
}

/** What the chat has and what this phone has, line by line, before one of them is picked. */
export function MobileChatFileCompareSheet({
  visible,
  onClose,
  ...props
}: Props & { visible: boolean; onClose: () => void }): React.JSX.Element {
  return (
    <BottomDrawer visible={visible} onClose={onClose} contentScrollable dragContentToDismiss>
      {visible ? <Compared {...props} onClose={onClose} /> : null}
    </BottomDrawer>
  )
}

function Compared({
  mine,
  words: { t },
  readLatest,
  actions,
  onClose
}: Props & { onClose: () => void }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const [round, setRound] = useState(0)
  const [latest, setLatest] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    readLatest().then(
      (text) => live && setLatest(text),
      () => live && setFailed(true)
    )
    return () => {
      live = false
    }
  }, [readLatest, round])
  const rows = useMemo(() => (latest === null ? null : comparedRows(latest, mine)), [latest, mine])
  return (
    <>
      <SheetHeader
        title={t('files.chatFile.compareTitle', 'Compare versions')}
        subtitle={t('files.chatFile.compareLegend', '− latest in the chat · + yours')}
        onClose={onClose}
      />
      {failed ? (
        <MobileLoadErrorState
          error={t('chat.botFile.versionsFailed', 'Couldn’t load the versions.')}
          onRetry={() => {
            setFailed(false)
            setRound((value) => value + 1)
          }}
        />
      ) : rows === null ? (
        <MobileStateView loading title={t('common.loading', 'Loading…')} />
      ) : (
        <View style={styles.page}>
          <View style={styles.lines}>
            {rows.map(({ sign, text, line }) => (
              <Text
                key={line}
                style={[
                  styles.line,
                  sign === '−' && styles.theirs,
                  sign === '+' && styles.mine,
                  sign === '⋯' && styles.skipped
                ]}
              >
                {`${sign} ${text}`}
              </Text>
            ))}
          </View>
          <View style={styles.actions}>
            {actions.map(({ label, onPress }) => (
              <Pressable
                key={label}
                style={({ pressed }) => [styles.action, pressed && pressedStyle]}
                accessibilityRole="button"
                onPress={onPress}
              >
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </>
  )
}

function comparedRows(latest: string, mine: string): NumberedRow[] {
  const lines = (text: string): string[] =>
    text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
  const parts = diffLines(latest, mine, { stripTrailingCr: true, maxEditLength: MAX_CHANGES }) ?? [
    { value: latest, removed: true, added: false },
    { value: mine, removed: false, added: true }
  ]
  return parts
    .flatMap((part, index): Row[] => {
      const all = lines(part.value)
      if (part.added || part.removed) {
        return all.map((text) => ({ sign: part.added ? '+' : '−', text }))
      }
      const head = index === 0 ? 0 : AROUND
      const tail = index === parts.length - 1 ? 0 : AROUND
      const same = (shown: string[]): Row[] => shown.map((text) => ({ sign: ' ', text }))
      return all.length <= head + tail + 1
        ? same(all)
        : [
            ...same(all.slice(0, head)),
            { sign: '⋯', text: '' },
            ...same(tail > 0 ? all.slice(-tail) : [])
          ]
    })
    .slice(0, MAX_ROWS)
    .map((row, line) => ({ ...row, line }))
}

const stylesSheet = themedStyleSheet((colors) => ({
  page: { padding: layout.screenInset, gap: spacing.lg },
  lines: {
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden',
    paddingVertical: spacing.xs
  },
  line: {
    color: colors.textPrimary,
    fontFamily: codeFontFamily,
    fontSize: typography.metaSize,
    lineHeight: 20,
    paddingHorizontal: spacing.md
  },
  theirs: { backgroundColor: colors.diffDeletedBg },
  mine: { backgroundColor: colors.diffAddedBg },
  skipped: { color: colors.textMuted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: {
    flexGrow: 1,
    minHeight: hitTarget,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  actionText: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '500' }
}))
