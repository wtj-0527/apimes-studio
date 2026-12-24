import { expect, it } from 'vitest'
import { nativeChatPlainLinkClickBehavior as behavior } from './native-chat-link-click-behavior'

it('distinguishes a persisted default from an explicit choice only for chat Markdown', () => {
  const defaults = {
    terminalLinkClickBehavior: 'actions',
    terminalLinkActionPopoverEnabled: true
  } as const
  expect(behavior(defaults, 'notes.md')).toBe('open')
  expect(behavior({ ...defaults, terminalLinkClickBehaviorExplicit: true }, 'notes.md')).toBe(
    'actions'
  )
  expect(behavior({ terminalLinkClickBehavior: 'open' }, 'notes.mdx')).toBe('open')
  expect(behavior({ terminalLinkClickBehavior: 'none' }, 'notes.markdown')).toBe('none')
  expect(behavior({ terminalLinkActionPopoverEnabled: false }, 'notes.md')).toBe('open')
  expect(behavior({ ...defaults, terminalLinkActionPopoverEnabled: false }, 'notes.md')).toBe(
    'none'
  )
  expect(behavior(defaults, 'notes.txt')).toBe('actions')
  expect(behavior(defaults)).toBe('actions')
})
