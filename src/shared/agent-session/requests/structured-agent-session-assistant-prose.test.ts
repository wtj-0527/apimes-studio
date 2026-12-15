import { describe, expect, it } from 'vitest'
import { assistantProse } from './structured-agent-session-assistant-prose'

const STORE = '/Users/me/Library/Application Support/apimes-studio/agent-session-attachments'

describe('assistantProse', () => {
  it('names the files a bot sent, never their store paths', () => {
    const prose = assistantProse([
      { type: 'text', text: 'This week’s report' },
      {
        type: 'text',
        presentation: 'bot-chat-file',
        text: `@"${STORE}/0b6f2a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/weekly report.zip"`
      },
      {
        type: 'text',
        presentation: 'bot-chat-file',
        text: `@${STORE.replaceAll(' ', '')}/1c7a3b4f-2d3e-4f5a-9b0c-1d2e3f4a5b6c/metrics.csv`
      }
    ])
    expect(prose).toBe('This week’s report\nweekly report.zip\nmetrics.csv')
    expect(prose).not.toContain('agent-session-attachments')
  })
})
