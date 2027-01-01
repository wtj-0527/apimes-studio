import { Pressable, Text, View } from 'react-native'
import { TransferLine } from '../../../../components/transfer/TransferLine'
import { splitChatFileName } from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { stylesSheet } from './mobile-bot-file-card-styles'
import type { MobileChatFileCardControls, MobileChatFileTool } from './use-mobile-chat-file-card'

/** The file's name, cut before its extension, over what's new about it or `fallback`. */
export function MobileChatFileNameLines({
  controls,
  fallback,
  hint,
  transfer = controls.transfer
}: {
  controls: Pick<MobileChatFileCardControls, 'name' | 'news' | 'failed' | 'openNote' | 'transfer'>
  fallback: string
  /** What pressing does, said after `fallback` only where it fits whole. */
  hint?: string | undefined
  /** What has arrived of a download, its own or one to play the file. */
  transfer?: { bytes: number; total: number } | null
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const { failed, openNote } = controls
  const { stem, extension } = splitChatFileName(controls.name)
  return (
    <View style={styles.text}>
      <View style={styles.nameRow}>
        <Text style={[styles.name, styles.stem]} numberOfLines={1}>
          {stem}
        </Text>
        <Text style={styles.name}>{extension}</Text>
      </View>
      {transfer ? (
        <TransferLine bytes={transfer.bytes} total={transfer.total} style={styles.meta} />
      ) : hint && !controls.news ? (
        <View style={styles.hintLine}>
          <Text style={styles.meta}>{fallback}</Text>
          <Text style={styles.meta}>{`· ${hint}`}</Text>
        </View>
      ) : (
        <Text
          style={[styles.meta, failed && { color: colors.statusRed }]}
          numberOfLines={failed || openNote ? 2 : 1}
          accessibilityLiveRegion="polite"
        >
          {controls.news ?? fallback}
        </Text>
      )}
    </View>
  )
}

/** ⋯, or while a save runs or failed, what to do about that. */
export function MobileChatFileTools({
  tools,
  name
}: {
  tools: readonly MobileChatFileTool[]
  name: string
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  return (
    <>
      {tools.map(({ Icon, label, run }) => (
        <Pressable
          key={label}
          testID="bot-file-action"
          style={({ pressed }) => [styles.action, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${name}`}
          onPress={run}
        >
          <Icon size={20} color={colors.textSecondary} strokeWidth={2} />
        </Pressable>
      ))}
    </>
  )
}

export function MobileChatFileProgress({
  controls
}: {
  controls: Pick<MobileChatFileCardControls, 'running' | 'percent'>
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  return controls.running ? (
    <View style={styles.track} pointerEvents="none">
      <View style={[styles.fill, { width: `${controls.percent}%` }]} />
    </View>
  ) : null
}
