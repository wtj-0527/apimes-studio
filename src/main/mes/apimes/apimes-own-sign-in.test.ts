import { describe, expect, it } from 'vitest'
import { grokAuthHoldsToken, ownLoginMissing } from './apimes-own-sign-in'

describe('ownLoginMissing', () => {
  const missing = async () => {
    throw new Error('ENOENT')
  }
  const signedIn = async () => JSON.stringify({ 'https://auth.x.ai': { key: 'tok' } })

  it('Grok without auth.json or XAI_API_KEY has no login of its own', async () => {
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: missing })).toBe(true)
    expect(
      await ownLoginMissing('grok', { env: { XAI_API_KEY: ' ' }, readGrokAuth: missing })
    ).toBe(true)
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: async () => '{}' })).toBe(true)
  })

  it('a Grok sign-in or API key counts', async () => {
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: signedIn })).toBe(false)
    expect(
      await ownLoginMissing('grok', { env: { XAI_API_KEY: 'k' }, readGrokAuth: missing })
    ).toBe(false)
  })

  it('other agents leave it to their own listing', async () => {
    expect(await ownLoginMissing('claude', { env: {}, readGrokAuth: missing })).toBe(false)
  })

  it('reads auth.json the way readGrokAuthSession does', () => {
    expect(grokAuthHoldsToken('{"cursor::session":{"key":"t"}}')).toBe(true)
    expect(grokAuthHoldsToken('{"https://auth.x.ai":{"key":""}}')).toBe(false)
    expect(grokAuthHoldsToken('not json')).toBe(false)
  })
})
