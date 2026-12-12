import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { mesChatModel, mesChatSignInSentence } from './mes-apimes-chat-sign-in'
import type { SessionOptionDescriptor } from '../../../../../shared/native-chat/input/native-chat-session-options'

describe('mesChatSignInSentence', () => {
  it('asks a signed-in user for a Token Plan rather than another sign-in', () => {
    expect(mesChatSignInSentence({ apimesPlan: true }, true, 'Codex', translate)).toBe(
      'APIMes models need a Token Plan. Buy one, or sign in to Codex to use your own account.'
    )
    expect(mesChatSignInSentence({ apimesPlan: true }, false, 'Codex', translate)).toBe(
      'APIMes models need a Token Plan. Buy one to start chatting.'
    )
  })

  it('offers the sign-ins while signed out', () => {
    expect(mesChatSignInSentence({}, true, 'Codex', translate)).toBe(
      'Sign in to Codex or APIMes to start chatting.'
    )
    expect(mesChatSignInSentence({}, false, 'Codex', translate)).toBe(
      'Sign in to APIMes to start chatting.'
    )
    expect(mesChatSignInSentence(null, false, 'Codex', translate)).toBeUndefined()
  })
})

describe('mesChatModel', () => {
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
    expect(mesChatModel([model])).toEqual({ model: '["deepseek-official","deepseek-v4-flash"]' })
    expect(mesChatModel([])).toEqual({})
  })
})
