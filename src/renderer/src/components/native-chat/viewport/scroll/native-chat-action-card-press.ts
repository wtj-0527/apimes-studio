import type { HTMLAttributes, SyntheticEvent } from 'react'
import { nativeChatPressHoldsCard } from '#shared/native-chat/transcript/turns/native-chat-action-cards'

/** Tells `hold` which row a press lands in, where new text would push it along. */
export function nativeChatActionCardPress(
  isFollowingEnd: () => boolean,
  hold: ((messageId: string) => void) | undefined
): Pick<HTMLAttributes<HTMLDivElement>, 'onPointerDownCapture' | 'onClickCapture'> {
  const press = (event: SyntheticEvent<HTMLDivElement>): void => {
    if (
      !hold ||
      !nativeChatPressHoldsCard(isFollowingEnd(), event.currentTarget) ||
      !(event.target instanceof Element)
    ) {
      return
    }
    const id = event.target
      .closest('[data-native-chat-message-id]')
      ?.getAttribute('data-native-chat-message-id')
    if (id) {
      hold(id)
    }
  }
  // A keyboard press only clicks.
  return { onPointerDownCapture: press, onClickCapture: press }
}
