import { useMobileNativeChatDraftInputs } from './drafts/mobile-native-chat-draft-inputs'
import { useMobileUiLocale } from '../../../i18n/use-mobile-translation'
import { Pressable, Text, View } from 'react-native'
import { useThemedStyles } from '../../../theme/themed-styles'
import { stylesSheet } from '../mobile-native-chat-view-styles'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { MobileNativeChatComposer } from './MobileNativeChatComposer'
import type { MobileNativeChatComposerProps } from './mobile-native-chat-composer-props'
import { useMobileNativeChatDraft } from './drafts/mobile-native-chat-draft-store'

export function MobileNativeChatDraftComposer({
  draftKey,
  readOnly,
  ...props
}: Omit<MobileNativeChatComposerProps, 'value'> & {
  draftKey: string | null
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const hint = readOnly
    ? t('session.nativeChatView.sendInRoom', 'Send messages in the group chat.')
    : props.placeholder
  const draft = useMobileNativeChatDraft(draftKey)
  const incoming = useMobileNativeChatDraftInputs(draftKey, 'incoming')
  const imported = useMobileNativeChatDraftInputs(draftKey, 'imported')
  const zh = useMobileUiLocale().startsWith('zh')
  const offline = !!props.offline && !!imported?.length
  const blocked = !!props.structured?.files.some((file) => !!file.progress && !file.path)

  return (
    <>
      {readOnly && draft ? (
        <View style={styles.inputLockStatusRow}>
          <Text style={styles.inputLockStatus}>{hint}</Text>
        </View>
      ) : null}
      {offline ? (
        <Text style={styles.inputLockStatus}>
          {zh ? '连上电脑后可发送' : 'Send after reconnecting'}
        </Text>
      ) : blocked && incoming && props.structured?.fileNotice ? (
        <Pressable onPress={incoming.retry}>
          <Text style={styles.inputLockStatus}>{zh ? '重试' : 'Retry'}</Text>
        </Pressable>
      ) : null}
      <MobileNativeChatComposer
        {...props}
        sendDisabled={props.sendDisabled || offline || blocked}
        value={draft}
        readOnly={readOnly}
        disabled={readOnly || props.disabled}
        placeholder={hint}
      />
    </>
  )
}
