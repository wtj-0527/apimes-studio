// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { nativeChatActionCardPress } from './native-chat-action-card-press'

function pressed(following: boolean, contentHeight: number): string[] {
  const held: string[] = []
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  flushSync(() =>
    root.render(
      createElement(
        'div',
        nativeChatActionCardPress(
          () => following,
          (id) => held.push(id)
        ),
        createElement('div', { 'data-native-chat-message-id': 'ask1' }, createElement('button'))
      )
    )
  )
  const scroller = host.firstElementChild!
  Object.defineProperty(scroller, 'clientHeight', { value: 600 })
  Object.defineProperty(scroller, 'scrollHeight', { value: contentHeight })
  host.querySelector('button')!.click()
  root.unmount()
  host.remove()
  return held
}

it('holds a pressed card wherever new text would push it along', () => {
  // Shorter than the view: nothing scrolls, so following the end doesn't keep the card still.
  expect(pressed(true, 600)).toEqual(['ask1'])
  expect(pressed(true, 2000)).toEqual([])
  expect(pressed(false, 2000)).toEqual(['ask1'])
})
