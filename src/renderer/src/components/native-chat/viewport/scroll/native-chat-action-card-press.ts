import type { HTMLAttributes, SyntheticEvent } from 'react'

/** Tells `hold` which row a press lands in. At the end of the chat the last card already stays put. */
export function nativeChatActionCardPress(
  isFollowingEnd: () => boolean,
  hold: ((messageId: string) => void) | undefined
): Pick<HTMLAttributes<HTMLDivElement>, 'onPointerDownCapture' | 'onClickCapture'> {
  const press = (event: SyntheticEvent<HTMLDivElement>): void => {
    if (!hold || isFollowingEnd() || !(event.target instanceof Element)) {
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
