import { nativeChatPressHoldsCard } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-action-cards'
import { mobileNativeChatRowKeyAt } from './mobile-native-chat-reading-place'

/** The key of the row a tap landed in, where new text would push that row along. */
export function mobileNativeChatPressedRowKey(
  target: EventTarget,
  following: boolean,
  scroller: { scrollHeight: number; clientHeight: number } | null
): string | undefined {
  return nativeChatPressHoldsCard(following, scroller)
    ? mobileNativeChatRowKeyAt(target)
    : undefined
}
