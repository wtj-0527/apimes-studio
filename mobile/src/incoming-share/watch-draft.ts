import {
  subscribeMobileDraftText,
  readMobileNativeChatDraftText
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-store'
import {
  subscribeMobileNativeChatDraftInputs,
  readMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
export function watchDraft(scope: string, keys: Set<string>, remove: (key?: string) => void) {
  const check = () => {
    const draft = readMobileNativeChatDraftInputs(scope)
    for (const key of keys) {
      if ([...draft.files, ...draft.images].some((item) => item.id === key)) {
        continue
      }
      keys.delete(key)
      remove(key)
    }
    if (!keys.size && !readMobileNativeChatDraftText(scope)) {
      unsubscribe()
      remove()
    }
  }
  const stopText = subscribeMobileDraftText(check)
  const stopInputs = subscribeMobileNativeChatDraftInputs(scope, check)
  const unsubscribe = () => {
    stopText()
    stopInputs()
  }
  return unsubscribe
}
