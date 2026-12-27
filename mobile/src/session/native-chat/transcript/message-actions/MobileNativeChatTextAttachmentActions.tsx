import { memo, useMemo } from 'react'
import { Text, View } from 'react-native'
import {
  isChatAttachmentStorePath,
  nativeChatAttachmentPaths,
  chatTextAttachmentName
} from '../../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { useMobileNativeChatOpenFile } from '../../links/mobile-native-chat-open-file-context'
import { attachmentKind } from '../../../../files/attachments/attachment-download'
import { MobileBotFileCard } from '../message-content/MobileBotFileCard'
import { stylesSheet } from '../messages/mobile-native-chat-message-styles'
import { useThemedStyles } from '../../../../theme/themed-styles'

export const TextAttachmentActions = memo(function TextAttachmentActions(props: {
  text: string
  pastedText: string
}) {
  const styles = useThemedStyles(stylesSheet)
  const { text, pastedText } = props
  const onOpenFile = useMobileNativeChatOpenFile()
  const paths = useMemo(() => nativeChatAttachmentPaths(text), [text])
  return paths.map((path) =>
    attachmentKind(path) === 'video' && isChatAttachmentStorePath(path) ? (
      // The bubble is as wide as what it holds, so the video brings its own width.
      <View key={path} style={{ width: 320, maxWidth: '100%' }}>
        <MobileBotFileCard path={path} />
      </View>
    ) : (
      <Text
        key={path}
        accessibilityRole="button"
        onPress={() => onOpenFile?.(path)}
        style={styles.agentAttribution}
      >
        {chatTextAttachmentName(path, pastedText)}
      </Text>
    )
  )
})
