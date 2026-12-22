import { PartErrorBoundary } from '../../../components/feedback/PartErrorBoundary'
import { MobileNativeChatComposer } from './MobileNativeChatComposer'
import type { MobileNativeChatComposerProps } from './mobile-native-chat-composer-props'
import { useMobileNativeChatDraft } from './drafts/mobile-native-chat-draft-store'

export function MobileNativeChatDraftComposer({
  draftKey,
  ...props
}: Omit<MobileNativeChatComposerProps, 'value'> & { draftKey: string | null }): React.JSX.Element {
  const value = useMobileNativeChatDraft(draftKey)
  return (
    <PartErrorBoundary resetKey={props.sendSurfaceId}>
      <MobileNativeChatComposer {...props} value={value} />
    </PartErrorBoundary>
  )
}
