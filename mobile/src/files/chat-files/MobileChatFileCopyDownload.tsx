import { useState } from 'react'
import { Text, View } from 'react-native'
import type { ChatFileWords } from '../../../../src/shared/chat-files/chat-file-words'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { useMobileChatFileCard } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import { layout, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { MobileChatDocumentDownload } from '../attachments/MobileChatDocumentDownload'
import { startMobileBotFileDownload } from '../attachments/mobile-bot-file-downloads'
import { storeMobileChatFileCopy } from './mobile-chat-file-client'
import { MobileChatFileNoticeAction } from './MobileChatFileNoticeAction'

/** Saves the text on the screen as a file of its own, for edits the chat can no longer take. */
export function MobileChatFileCopyDownload({
  client,
  sharer,
  path,
  text,
  words
}: {
  client: RpcClient
  sharer: FileSharer
  path: string
  text: string
  words: ChatFileWords
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const { t } = words
  const [copy, setCopy] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const download = async (): Promise<void> => {
    setState('busy')
    try {
      const stored = await storeMobileChatFileCopy(client, path, new TextEncoder().encode(text))
      startMobileBotFileDownload(sharer, stored)
      setCopy(stored)
      setState('idle')
    } catch {
      setState('failed')
    }
  }
  return (
    <View style={styles.block}>
      <View style={styles.actions}>
        <MobileChatFileNoticeAction
          primary
          label={t('files.chatFile.downloadCopy', 'Download a copy')}
          disabled={state === 'busy'}
          onPress={() => void download()}
        />
      </View>
      {state === 'failed' ? (
        <Text style={styles.failed} accessibilityLiveRegion="polite">
          {t('chat.botFile.failed', "Couldn't download. Retry when connected.")}
        </Text>
      ) : copy ? (
        <View style={styles.progress}>
          <CopyProgress key={copy} path={copy} />
        </View>
      ) : null}
    </View>
  )
}

function CopyProgress({ path }: { path: string }): React.JSX.Element {
  return <MobileChatDocumentDownload controls={useMobileChatFileCard(path)} />
}

const stylesSheet = themedStyleSheet((colors) => ({
  block: { gap: spacing.sm },
  actions: { flexDirection: 'row' },
  // The progress bar brings its own page inset.
  progress: { marginHorizontal: -layout.screenInset },
  failed: { color: colors.statusRed, fontSize: typography.metaSize }
}))
