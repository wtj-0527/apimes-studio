import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { claudeOwnEndpointModels, withClaudeOwnEndpointModels } from './apimes-claude-own-endpoint'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const APIMES = 'https://www.apimes.com'
const opus = { id: 'claude-opus-5-5', label: 'Opus', isDefault: true, efforts: [] }

describe('Claude Code on an endpoint of its own', () => {
  it('lists the models its settings name there, the main one first', () => {
    const settings = {
      ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
      ANTHROPIC_MODEL: 'deepseek-v4-pro',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-pro',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-flash'
    }
    expect(claudeOwnEndpointModels(settings, {}, APIMES)).toEqual([
      'deepseek-v4-pro',
      'deepseek-flash'
    ])
    expect(claudeOwnEndpointModels(null, settings, APIMES)).toEqual([
      'deepseek-v4-pro',
      'deepseek-flash'
    ])
  })

  it("keeps Claude's list on Anthropic, APIMes, or with no model named", () => {
    expect(
      claudeOwnEndpointModels(
        { ANTHROPIC_BASE_URL: 'https://api.anthropic.com', ANTHROPIC_MODEL: 'x' },
        {},
        APIMES
      )
    ).toBeNull()
    expect(
      claudeOwnEndpointModels(
        { ANTHROPIC_BASE_URL: `${APIMES}/`, ANTHROPIC_MODEL: 'x' },
        {},
        APIMES
      )
    ).toBeNull()
    expect(
      claudeOwnEndpointModels(
        { ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic' },
        {},
        APIMES
      )
    ).toBeNull()
    expect(claudeOwnEndpointModels({}, {}, APIMES)).toBeNull()
    expect(withClaudeOwnEndpointModels([opus], null, {})).toEqual([opus])
  })
})
