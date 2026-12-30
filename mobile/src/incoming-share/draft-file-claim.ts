import type { MobileNativeChatDraftDestination } from '../session/native-chat/composer/drafts/mobile-native-chat-draft-destination'
import {
  readMobileNativeChatDraftInputs,
  subscribeMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'

export function draftHoldsFile(owner: MobileNativeChatDraftDestination, key: string): boolean {
  const { files, images } = readMobileNativeChatDraftInputs(owner.scope)
  return files.some((file) => file.id === key) || images.some((image) => image.id === key)
}

/** One upload's right to a card already in the draft: removal ends it for good, even if the file returns. */
export function claimDraftFile(owner: MobileNativeChatDraftDestination, key: string) {
  const removed = new AbortController()
  let scope = owner.scope
  let unsubscribe = subscribeMobileNativeChatDraftInputs(scope, check)

  function check() {
    if (!owner.active || !draftHoldsFile(owner, key)) {
      unsubscribe()
      removed.abort()
    } else if (owner.scope !== scope) {
      // The draft moved to another chat.
      unsubscribe()
      scope = owner.scope
      unsubscribe = subscribeMobileNativeChatDraftInputs(scope, check)
    }
  }

  return { removed: removed.signal, release: () => unsubscribe() }
}
