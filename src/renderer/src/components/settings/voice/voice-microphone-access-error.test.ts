import { expect, it } from 'vitest'
import { showsInlineAccessError } from './VoiceMicrophoneSetting'

const notFound = Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' })
const NOT_FOUND_TEXT = 'No microphone was found. Connect one, then try again.'

it('says a missing microphone once when the test panel already shows it', () => {
  expect(showsInlineAccessError(NOT_FOUND_TEXT, { kind: 'failed', error: notFound })).toBe(false)
})

it('keeps the inline error when the test panel shows nothing or something else', () => {
  expect(showsInlineAccessError(NOT_FOUND_TEXT, { kind: 'idle' })).toBe(true)
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
  expect(showsInlineAccessError(NOT_FOUND_TEXT, { kind: 'failed', error: denied })).toBe(true)
  expect(showsInlineAccessError(null, { kind: 'failed', error: notFound })).toBe(false)
})
