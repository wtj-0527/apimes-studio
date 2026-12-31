import { useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'
import { MobileSourceCopyButton } from '../components/code-presentation/MobileSourceCopyButton'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { stylesSheet } from '../session/native-chat/mobile-native-chat-view-styles'
import { useThemedStyles } from '../theme/themed-styles'
import { isDraftUnsaved, subscribeDraftFailures } from './durable-draft-rows'

/** Where `text` is typed: it is only on the screen while the phone keeps refusing to save it. */
export function DraftUnsavedNotice({ draftKey, text }: { draftKey: string | null; text: string }) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const read = () => draftKey !== null && isDraftUnsaved(draftKey)
  const isUnsaved = useSyncExternalStore(subscribeDraftFailures, read, read)
  if (!isUnsaved || !text.trim()) {
    return null
  }
  return (
    <View style={styles.sendError} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <View style={styles.sendErrorRow}>
        <Text style={styles.sendErrorText}>
          {t('session.draftUnsaved.notice', 'The draft couldn’t be saved to this phone')}
        </Text>
        <MobileSourceCopyButton
          text={text}
          accessibilityLabel={t('session.draftUnsaved.copy', 'Copy the draft')}
          padded
        />
      </View>
    </View>
  )
}
