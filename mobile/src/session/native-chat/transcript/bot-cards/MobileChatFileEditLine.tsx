import { StyleSheet, Text } from 'react-native'
import type { ChatFileEdit } from '../../../../../../src/shared/chat-files/chat-file-edit'
import { chatFileEditLine } from '../../../../../../src/shared/native-chat/chat-files/chat-file-words'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { typography } from '../../../../theme/mobile-theme'
import { useMobileChatFileWords } from '../message-content/use-mobile-chat-file-words'

/** The chat's quiet line saying who changed one of its files. */
export function MobileChatFileEditLine({
  edit,
  fontScale
}: {
  edit: ChatFileEdit
  fontScale: number
}): React.JSX.Element {
  const colors = useMobileColors()
  const size = typography.metaSize * fontScale
  return (
    <Text
      style={[styles.line, { color: colors.textMuted, fontSize: size, lineHeight: size * 1.4 }]}
    >
      {chatFileEditLine(edit, useMobileChatFileWords())}
    </Text>
  )
}

const styles = StyleSheet.create({ line: { textAlign: 'center', paddingHorizontal: 16 } })
