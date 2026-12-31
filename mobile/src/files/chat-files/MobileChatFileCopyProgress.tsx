import { Text, View } from 'react-native'
import type { ChatFileWords } from '../../../../src/shared/native-chat/chat-files/chat-file-words'
import {
  NativeVerbError,
  type NativeVerbReason
} from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'
import { FileShareRefusedError } from '../../platform/file-sharing/file-sharer-contract'
import { useMobileChatFileCard } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import { layout, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { MobileChatDocumentDownload } from '../attachments/MobileChatDocumentDownload'
import type { MobileChatFileCopy, MobileChatFileCopyFailure } from './use-mobile-chat-file-copy'

/** How the download of the text on the screen is going, or which step of it failed. */
export function MobileChatFileCopyProgress({
  copy,
  connected,
  words
}: {
  copy: MobileChatFileCopy['copy']
  connected: boolean
  words: ChatFileWords
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  if (copy.state === 'stored') {
    return <StoredCopy key={copy.path} path={copy.path} connected={connected} words={words} />
  }
  if (copy.state === 'idle') {
    return null
  }
  const failed = copy.state === 'failed'
  return (
    <View style={styles.bar}>
      <Text style={[styles.text, failed && styles.failed]} accessibilityLiveRegion="polite">
        {failed
          ? failureWords(copy.reason, words)
          : words.t('chat.botFile.starting', 'Starting download…')}
      </Text>
    </View>
  )
}

function StoredCopy({
  path,
  connected,
  words
}: {
  path: string
  connected: boolean
  words: ChatFileWords
}): React.JSX.Element {
  const controls = useMobileChatFileCard(path)
  const { state } = controls
  // A refusal of the phone's own already says why.
  const news =
    state.status === 'failed' && !(state.error instanceof FileShareRefusedError)
      ? failureWords(connected ? transferFailure(state.error) : 'offline', words)
      : controls.news
  return <MobileChatDocumentDownload controls={{ ...controls, news }} />
}

const AWAY: readonly NativeVerbReason[] = ['native_file_offline', 'native_file_timeout']
const ON_THE_PHONE: readonly NativeVerbReason[] = [
  'native_file_no_space',
  'native_file_write_failed',
  'native_save_permission_denied'
]

function transferFailure(error: unknown): MobileChatFileCopyFailure {
  if (!(error instanceof NativeVerbError)) {
    return 'other'
  }
  return AWAY.includes(error.reason)
    ? 'offline'
    : ON_THE_PHONE.includes(error.reason)
      ? 'phone'
      : 'other'
}

function failureWords(reason: MobileChatFileCopyFailure, { t }: ChatFileWords): string {
  switch (reason) {
    case 'disk':
      return t(
        'files.chatFile.copyDiskFull',
        'The disk of the chat’s computer is full, so the copy can’t be made. Free up space there and try again.'
      )
    case 'offline':
      return t(
        'files.chatFile.copyOffline',
        'Can’t reach the chat’s computer, which has to make the copy. Try again when connected.'
      )
    case 'phone':
      return t(
        'files.chatFile.copyNotOnPhone',
        'The copy couldn’t be saved to this phone. Try again.'
      )
    case 'other':
      return t('files.chatFile.copyFailed', 'The copy couldn’t be downloaded. Try again.')
  }
}

const stylesSheet = themedStyleSheet((colors) => ({
  bar: {
    paddingHorizontal: layout.screenInset,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  text: { color: colors.textSecondary, fontSize: typography.metaSize, lineHeight: 18 },
  failed: { color: colors.statusRed }
}))
