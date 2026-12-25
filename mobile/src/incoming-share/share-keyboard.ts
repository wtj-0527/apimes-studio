import { resolveBottomDrawerKeyboardInset } from '../components/bottom-drawer/bottom-drawer-keyboard-inset'

export function shareBottomPadding(
  screen: number,
  frame: number,
  keyboard: number,
  bottom: number
) {
  if (keyboard <= 0) {
    return bottom
  }
  const inset = resolveBottomDrawerKeyboardInset({
    keyboardHeight: keyboard,
    bottomInset: bottom,
    fillAvailable: true,
    platform: 'android'
  })
  // A modal may have already resized for part or all of the IME.
  return Math.max(0, inset - Math.max(0, screen - frame))
}
