import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../src/shared/branding/apimes-fork-mode'
import { hasUnsupportedNewResult } from './bot-automation-edit-draft'

describe('a results place this build cannot reach', () => {
  beforeAll(() => setApimesUpstreamTestMode(false))
  afterAll(() => setApimesUpstreamTestMode(true))

  it.each([
    ['Slack', 'https://example.slack.com/archives/C0123ABCD'],
    ['Discord', 'https://discord.com/channels/123456789012345678/234567890123456789'],
    [
      'Teams',
      'https://teams.microsoft.com/l/channel/19%3Aabc%40thread.tacv2/General?groupId=11111111-2222-3333-4444-555555555555&tenantId=66666666-7777-8888-9999-000000000000'
    ],
    ['Linear', 'https://linear.app/example/issue/ENG-123/title']
  ])('stops a pasted %s link, keeps a saved one, and lets it be cleared', (_app, link) => {
    const target = (resultsTo: { channel: string }) => ({
      botId: 'bot-1',
      runsIn: 'new' as const,
      resultsTo
    })
    const draft = { target: target({ channel: link }), savedResultsTo: 'chat' as const }

    expect(hasUnsupportedNewResult(draft)).toBe(true)
    expect(
      hasUnsupportedNewResult({ target: draft.target, savedResultsTo: draft.target.resultsTo })
    ).toBe(false)
    expect(hasUnsupportedNewResult({ ...draft, target: target({ channel: '' }) })).toBe(false)
    expect(hasUnsupportedNewResult({ ...draft, target: target({ channel: '#general' }) })).toBe(
      false
    )
  })
})
