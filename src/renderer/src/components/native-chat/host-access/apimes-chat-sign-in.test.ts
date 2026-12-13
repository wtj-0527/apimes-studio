import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { apimesChatModel, apimesChatSignInSentence } from './apimes-chat-sign-in'
import type { SessionOptionDescriptor } from '../../../../../shared/native-chat/input/native-chat-session-options'

describe('apimesChatSignInSentence', () => {
  it('asks a signed-in user for a Token Plan rather than another sign-in', () => {
    expect(apimesChatSignInSentence({ apimesPlan: true }, true, 'Codex', translate)).toBe(
      'APIMes models need a Token Plan. Buy one, or sign in to Codex to use your own account.'
    )
    expect(apimesChatSignInSentence({ apimesPlan: true }, false, 'Codex', translate)).toBe(
      'APIMes models need a Token Plan. Buy one to start chatting.'
    )
  })

  it('offers the sign-ins while signed out', () => {
    expect(apimesChatSignInSentence({}, true, 'Codex', translate)).toBe(
      'Sign in to Codex or APIMes to start chatting.'
    )
    expect(apimesChatSignInSentence({}, false, 'Codex', translate)).toBe(
      'Sign in to APIMes to start chatting.'
    )
    expect(apimesChatSignInSentence(null, false, 'Codex', translate)).toBeUndefined()
  })
})

describe('apimesChatModel', () => {
  it("reads the model option's current value", () => {
    const model: SessionOptionDescriptor = {
      id: 'model',
      label: 'Model',
      category: 'model',
      kind: {
        type: 'select',
        currentValue: '["deepseek-official","deepseek-v4-flash"]',
        choices: []
      },
      valueSource: 'reported',
      settable: true,
      transport: 'agent-session'
    }
    expect(apimesChatModel([model])).toEqual({ model: '["deepseek-official","deepseek-v4-flash"]' })
    expect(apimesChatModel([])).toEqual({})
  })
})
