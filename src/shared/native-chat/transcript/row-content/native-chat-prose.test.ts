import { describe, expect, it } from 'vitest'
import { nativeChatProseToMarkdown } from './native-chat-prose'

describe('nativeChatProseToMarkdown', () => {
  it('names a file a bot sent instead of leaking its attachment-store path into copy and previews', () => {
    const path =
      '/Users/a/Library/apimes-studio/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/weekly report.zip'
    expect(
      nativeChatProseToMarkdown([
        { type: 'text', text: 'Here it is' },
        { type: 'text', presentation: 'bot-chat-file', text: `@"${path}"` },
        { type: 'text', text: `@"${path}"` }
      ])
    ).toBe(`Here it is\n\nweekly report.zip\n\n@"${path}"`)
  })
})
