import { expect, it } from 'vitest'
import {
  mobileNativeChatDraftDestination,
  updateMobileNativeChatDraftInputs,
  readMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
import {
  pruneMobileNativeChatTabDrafts,
  closeMobileNativeChatTabDraft
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-store'
import { watchDraft } from './watch-draft'

it('does not discard a staged upload when a mirrored tab list temporarily omits its chat', () => {
  const scope = 'pc\0work\0tab'
  const owner = mobileNativeChatDraftDestination(scope)
  const discarded: string[] = []
  updateMobileNativeChatDraftInputs(owner, (inputs) => ({
    ...inputs,
    imported: ['batch'],
    incoming: { close: () => discarded.push('closed'), pick: async () => {}, retry: () => {} },
    files: [
      {
        id: 'audio',
        name: 'audio.m4a',
        mime: 'audio/mp4',
        byteLength: 5,
        path: null,
        progress: 'pending'
      }
    ]
  }))
  const stop = watchDraft(scope, new Set(['audio']), (key) => discarded.push(key ?? 'all'))
  pruneMobileNativeChatTabDrafts('pc', 'work', [], ['other'])
  expect(discarded).toEqual([])
  expect(readMobileNativeChatDraftInputs(scope).files[0]?.id).toBe('audio')
  stop()
  closeMobileNativeChatTabDraft(scope)
  expect(discarded).toEqual(['closed'])
})

it('removes only a discarded chip and leaves the rest recoverable after refocus', () => {
  const scope = 'pc\0work\0files'
  const owner = mobileNativeChatDraftDestination(scope)
  const discarded: string[] = []
  const file = (id: string) => ({ id, name: id, mime: 'audio/mp4', byteLength: 10, path: null })
  updateMobileNativeChatDraftInputs(owner, (inputs) => ({
    ...inputs,
    files: [file('a'), file('b')]
  }))
  const stop = watchDraft(scope, new Set(['a', 'b']), (key) => discarded.push(key ?? 'all'))
  updateMobileNativeChatDraftInputs(owner, (inputs) => ({ ...inputs, files: [file('b')] }))
  stop()
  expect(discarded).toEqual(['a'])
  const leave = watchDraft(scope, new Set(['b']), (key) => discarded.push(key ?? 'all'))
  expect(readMobileNativeChatDraftInputs(scope).files.map((f) => f.id)).toEqual(['b'])
  updateMobileNativeChatDraftInputs(owner, (inputs) => ({ ...inputs, files: [] }))
  expect(discarded).toEqual(['a', 'b', 'all'])
  leave()
  closeMobileNativeChatTabDraft(scope)
})
