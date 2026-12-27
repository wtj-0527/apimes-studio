import { afterEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { BOT_AGENTS } from '../../shared/bots/core/bot-agents'
import { CHAT_APP_SOURCES } from '../../shared/connectors/chat-app-registry'

const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => {
  Object.defineProperty(process, 'platform', platformDescriptor)
  setApimesUpstreamTestMode(true)
  vi.resetModules()
})

it('brands shell previews and preserves literal arguments', async () => {
  setApimesUpstreamTestMode(false)
  const { formatAgentToolPreviewLine } =
    await import('../../shared/agent-status/presentation/agent-tool-preview')
  const preview = (toolInput: string) =>
    formatAgentToolPreviewLine({ toolName: 'shell', toolInput }, false)
  const command = '"${APIMES_STUDIO_CLI_COMMAND:-apimes}" click --page 1'
  const { nativeChatCommandRow } =
    await import('../../shared/native-chat/tools/native-chat-command-row')
  expect(nativeChatCommandRow('shell', { command })).toMatchObject({
    text: 'apimes click --page 1',
    command
  })
  expect(preview(command)).toBe('shell: apimes click --page 1')
  expect(preview('echo "orca click"')).toBe('shell: echo "orca click"')
})

it.each(['darwin', 'linux', 'win32'])(
  'brands complete bot instructions on %s',
  async (platform) => {
    setApimesUpstreamTestMode(false)
    Object.defineProperty(process, 'platform', { value: platform })
    const bot = await import('./turns/bot-preamble')
    const { formatBotRulesUpdate } = await import('../../shared/bots/turns/bot-rules-update-text')
    expect(bot.BOT_ORCA_CLI).toBe(
      platform === 'win32' ? 'apimes' : '"${APIMES_STUDIO_CLI_COMMAND:-apimes}"'
    )
    const { lookAroundPrompt } = await import('./look-around/bot-look-around-prompt')
    const history = { open: [], started: [], dismissed: [] }
    expect(lookAroundPrompt({ focus: '', history })).not.toMatch(/orca/i)
    expect(lookAroundPrompt({ focus: 'Orca issues', history })).toContain('Orca issues')
    const userText = bot.buildBotPreamble({
      name: 'Orca',
      agent: 'claude',
      soul: 'orca bot list',
      memory: 'Orca notes'
    })
    expect(userText).toContain('You are Orca,')
    expect(userText).toContain('orca bot list')
    expect(userText).toContain('Orca notes')
    expect(formatBotRulesUpdate({ name: 'Test', block: bot.botRulesBlock('claude') })).not.toMatch(
      /orca/i
    )
    for (const agent of BOT_AGENTS) {
      for (let mask = -1; mask < 2 ** CHAT_APP_SOURCES.length; mask++) {
        const chatApps = mask < 0 ? undefined : CHAT_APP_SOURCES.filter((_, i) => mask & (1 << i))
        const text = bot.buildBotPreamble({
          name: 'Test',
          agent,
          soul: null,
          memory: null,
          chatApps
        })
        expect(text.split('\n').filter((line) => /orca/i.test(line))).toEqual([])
      }
    }
    expect([bot.BOT_FIRST_RUN_RULES, bot.BOT_APPEND_FIRST_RUN_RULES].join('\n')).not.toMatch(
      /orca/i
    )
  }
)
