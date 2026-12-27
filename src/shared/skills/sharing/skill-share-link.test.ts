import { afterEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'
import { parseBotShareId, parseSkillShareId, skillSharePageUrl } from './skill-share-link'

describe('share links in APIMes Studio', () => {
  afterEach(() => setApimesUpstreamTestMode(true))

  it('accepts APIMes share pages and the app scheme, never Orca-hosted ones', () => {
    setApimesUpstreamTestMode(false)
    expect(parseSkillShareId('https://share.apimes.com/skills/share/abc_123')).toBe('abc_123')
    expect(parseBotShareId('https://share.apimes.com/bots/share/b1')).toBe('b1')
    expect(parseBotShareId('https://open.apimes.com/bots/share/b1')).toBe('b1')
    expect(parseSkillShareId('apimes-studio://skills/share/abc')).toBe('abc')
    expect(parseSkillShareId('https://app.orca.dev/skills/share/abc')).toBeNull()
    expect(parseSkillShareId('https://evil.example/skills/share/abc')).toBeNull()
    expect(parseSkillShareId('abc')).toBe('abc')
  })

  it('hands out APIMes share pages', () => {
    setApimesUpstreamTestMode(false)
    expect(skillSharePageUrl('abc')).toBe('https://share.apimes.com/skills/share/abc')
    expect(parseSkillShareId(skillSharePageUrl('abc'))).toBe('abc')
  })

  it('keeps the upstream hosts in upstream test mode', () => {
    setApimesUpstreamTestMode(true)
    expect(parseSkillShareId('https://app.orca.dev/skills/share/abc')).toBe('abc')
    expect(skillSharePageUrl('abc')).toBe('https://app.orca.dev/skills/share/abc')
  })
})
