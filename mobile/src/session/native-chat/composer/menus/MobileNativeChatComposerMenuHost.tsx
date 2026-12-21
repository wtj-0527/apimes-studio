import {
  createNativeChatReplyQuoteChannel,
  NativeChatReplyQuoteContext
} from '../quotes/native-chat-reply-quote'
import { createContext, useContext, useRef, useMemo, type ReactNode, type RefObject } from 'react'
import { View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native'

const ComposerMenuHostContext = createContext<RefObject<HostInstance | null> | null>(null)

/** The part of a screen a composer's `/` and `@` menus may cover; every screen with a composer wraps it in one. */
export function MobileNativeChatComposerMenuHost({
  style,
  testID,
  sessionId = null,
  children
}: {
  style?: StyleProp<ViewStyle>
  testID?: string
  sessionId?: string | null
  children: ReactNode
}): React.JSX.Element {
  const ref = useRef<HostInstance>(null)
  // One chat's transcript and composer share it, so a message's Reply reaches this chat's composer.
  const replyQuote = useMemo(() => createNativeChatReplyQuoteChannel(sessionId), [sessionId])
  return (
    <ComposerMenuHostContext value={ref}>
      <NativeChatReplyQuoteContext value={replyQuote}>
        <View ref={ref} testID={testID} style={style}>
          {children}
        </View>
      </NativeChatReplyQuoteContext>
    </ComposerMenuHostContext>
  )
}

export function useMobileNativeChatComposerMenuHost(): RefObject<HostInstance | null> | null {
  return useContext(ComposerMenuHostContext)
}
