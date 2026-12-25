import {
  subscribeMobileDraftText,
  readMobileNativeChatDraftText
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-store'
import {
  mobileNativeChatDraftDestination,
  subscribeMobileNativeChatDraftInputs,
  readMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
import { readMobileNativeChatInFlightSendsByScope } from '../session/native-chat/composer/delivery/mobile-native-chat-in-flight-sends'

export function watchDraft(scope: string, keys: Set<string>, remove: (key?: string) => void) {
  const owner = mobileNativeChatDraftDestination(scope)
  let watching = true
  const check = () => {
    if (!watching || !owner.active) {
      return
    }
    const draft = readMobileNativeChatDraftInputs(scope)
    for (const key of keys) {
      if ([...draft.files, ...draft.images].some((item) => item.id === key)) {
        continue
      }
      keys.delete(key)
      remove(key)
    }
    if (
      !keys.size &&
      !readMobileNativeChatDraftText(scope) &&
      !readMobileNativeChatInFlightSendsByScope().has(scope)
    ) {
      unsubscribe()
      remove()
    }
  }
  const stopText = subscribeMobileDraftText(() => queueMicrotask(check))
  const stopInputs = subscribeMobileNativeChatDraftInputs(scope, check)
  const unsubscribe = () => {
    watching = false
    stopText()
    stopInputs()
  }
  return unsubscribe
}
