// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mobileNativeChatPressedRowKey } from './mobile-native-chat-pressed-row'
import { mobileNativeChatRowId } from './mobile-native-chat-reading-place'

it('finds the pressed row wherever new text would push it along', () => {
  const row = document.createElement('div')
  row.setAttribute('data-testid', mobileNativeChatRowId('ask1'))
  const button = row.appendChild(document.createElement('button'))
  const short = { clientHeight: 600, scrollHeight: 600 }
  const long = { clientHeight: 600, scrollHeight: 2000 }
  // Shorter than the view: nothing scrolls, so following the end doesn't keep the card still.
  expect(mobileNativeChatPressedRowKey(button, true, short)).toBe('ask1')
  expect(mobileNativeChatPressedRowKey(button, true, long)).toBeUndefined()
  expect(mobileNativeChatPressedRowKey(button, false, long)).toBe('ask1')
})
