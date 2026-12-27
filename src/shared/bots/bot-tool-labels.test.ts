import { describe, expect, it } from 'vitest'
import { botToolsLine, type BotToolsLineWords } from './tools/bot-tool-labels'

const WORDS: BotToolsLineWords = {
  none: 'None',
  from: (count) => `${count} from Claude Code`,
  more: (count) => `${count} more from Claude Code`,
  list: (names) => names.join(', '),
  hostMcp: 'Your MCP servers',
  hostMcpAndMore: (rest) => `Your MCP servers, ${rest}`
}

const SENTRY = { name: 'sentry' }
const INHERITED = [{ name: 'playwright' }, { name: 'context7' }]

describe('botToolsLine', () => {
  it('names the host MCP servers instead of None, and before any other tools', () => {
    const cases = [
      [{ own: [], inherited: [] }, 'Your MCP servers'],
      [{ own: [], inherited: INHERITED }, 'Your MCP servers, 2 from Claude Code'],
      [{ own: [SENTRY], inherited: [] }, 'Your MCP servers, Sentry'],
      [
        { own: [SENTRY], inherited: INHERITED },
        'Your MCP servers, Sentry · 2 more from Claude Code'
      ]
    ] as const
    for (const [tools, line] of cases) {
      expect(botToolsLine({ ...tools, hostMcpServers: true }, WORDS)).toBe(line)
    }
  })

  it('reads as before when the host servers are off or the host does not say', () => {
    expect(botToolsLine({ own: [], inherited: [], hostMcpServers: false }, WORDS)).toBe('None')
    expect(botToolsLine({ own: [], inherited: [] }, WORDS)).toBe('None')
    expect(botToolsLine({ own: [SENTRY], inherited: INHERITED }, WORDS)).toBe(
      'Sentry · 2 more from Claude Code'
    )
    expect(botToolsLine(null, WORDS)).toBeNull()
  })
})
