import { Text, View } from 'react-native'
import { TransferLine } from '../../components/transfer/TransferLine'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  MobileChatFileProgress,
  MobileChatFileTools
} from '../../session/native-chat/transcript/message-content/MobileChatFileCardParts'
import type { MobileChatFileCardControls } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import { layout, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { SavedFileActions } from './SavedFileActions'

/** A download asked for on this page, while there is something to say about it. */
export function MobileChatDocumentDownload({
  controls
}: {
  controls: MobileChatFileCardControls
}): React.JSX.Element | null {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { running, failed, saved, openNote, news, name, tools, transfer } = controls
  if (!running && !failed && !saved) {
    return null
  }
  const busy = running || failed
  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        {transfer ? (
          <View style={styles.transfer}>
            <TransferLine {...transfer} />
          </View>
        ) : (
          <Text style={[styles.text, failed && styles.failed]} accessibilityLiveRegion="polite">
            {busy || openNote ? news : t('chat.attachmentPreview.downloaded', 'Download complete')}
          </Text>
        )}
        {busy ? <MobileChatFileTools tools={tools} name={name} /> : null}
      </View>
      {saved && !busy ? (
        <SavedFileActions
          name={name}
          saved={saved}
          openLabel={t('chat.botFile.openWith', 'Open with…')}
        />
      ) : null}
      <MobileChatFileProgress controls={controls} />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  bar: {
    gap: spacing.sm,
    paddingHorizontal: layout.screenInset,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 28 },
  text: { flex: 1, color: colors.textSecondary, fontSize: typography.metaSize },
  transfer: { flex: 1 },
  failed: { color: colors.statusRed }
}))
