import { describe, expect, it } from 'vitest'
import { apimesModelAccount } from './apimes-model-account'

describe('apimesModelAccount', () => {
  it('reads own/ for the agents APIMes routes per chat', () => {
    expect(apimesModelAccount('codex', 'own/gpt-6.2-sol')).toBe('own')
    expect(apimesModelAccount('claude', 'claude-opus-5-5')).toBe('apimes')
  })

  it("reads the provider for agents that list their own beside APIMes's", () => {
    expect(apimesModelAccount('dsh', '["deepseek-official","deepseek-v4-flash"]')).toBe('own')
    expect(apimesModelAccount('dsh', '["apimes-messages","claude-opus-5-5"]')).toBe('apimes')
    expect(apimesModelAccount('opencode', 'apimes/claude-opus-5-5')).toBe('apimes')
    expect(apimesModelAccount('opencode', 'opencode/big-pickle')).toBe('own')
  })

  it('says nothing for an agent APIMes does not route', () => {
    expect(apimesModelAccount('droid', 'anything')).toBeNull()
  })
})
