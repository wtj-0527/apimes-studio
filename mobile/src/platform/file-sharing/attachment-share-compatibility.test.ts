import { expect, it } from 'vitest'
import { needsAttachmentSaveUpdate } from './attachment-share-compatibility'

it('recognizes a legacy shell refusal only for a valid stored attachment request', () => {
  const params = {
    action: 'open',
    attachmentPath:
      '/data/agent-session-attachments/695a0f2d-4fd1-4f3b-93dd-d0d74a6fa84b/example.apk'
  }
  expect(needsAttachmentSaveUpdate('native_verb_params', params)).toBe(true)
  expect(
    needsAttachmentSaveUpdate('native_verb_params', {
      ...params,
      attachmentPath: '/data/private.apk'
    })
  ).toBe(false)
  expect(needsAttachmentSaveUpdate('native_verb_failed', params)).toBe(false)
})
