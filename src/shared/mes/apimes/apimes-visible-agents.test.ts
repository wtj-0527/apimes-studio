import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../branding/mes-fork-mode'
import { ALL_TUI_AGENTS } from '../../agent-launch/catalog/tui-agent-display-names'
import {
  filterEnabledTuiAgents,
  isTuiAgentEnabled,
  pickTuiAgent
} from '../../agent-launch/catalog/tui-agent-selection'
import { apimesHiddenAgents, isApimesHiddenAgent } from './apimes-visible-agents'

const SHOWN = [
  'claude',
  'claude-agent-teams',
  'codex',
  'pi',
  'omp',
  'opencode',
  'opencode2',
  'kilo',
  'mimo-code',
  'codebuddy',
  'grok',
  'kimi',
  'qwen-code',
  'copilot',
  'cline',
  'goose',
  'hermes',
  'dsh',
  'openclaude',
  'command-code'
]

describe('APIMes Studio agent visibility', () => {
  beforeAll(() => setMesUpstreamTestMode(false))
  afterAll(() => setMesUpstreamTestMode(true))

  it('shows exactly the agents routed to APIMes', () => {
    expect(ALL_TUI_AGENTS.filter((agent) => !isApimesHiddenAgent(agent)).sort()).toEqual(
      [...SHOWN].sort()
    )
    expect(apimesHiddenAgents()).toContain('antigravity')
    expect(apimesHiddenAgents()).toContain('droid')
  })

  it('treats hidden agents as disabled without touching the user setting', () => {
    expect(isTuiAgentEnabled('antigravity', [])).toBe(false)
    expect(isTuiAgentEnabled('claude', [])).toBe(true)
    expect(isTuiAgentEnabled('claude', ['claude'])).toBe(false)
    expect(filterEnabledTuiAgents(['aider', 'codex', 'gemini'], [])).toEqual(['codex'])
    expect(pickTuiAgent('gemini', ['gemini', 'codex'], [])).toBe('codex')
    expect(pickTuiAgent(null, ['aider'], [])).toBeNull()
  })

  it('hides nothing in upstream test mode', () => {
    setMesUpstreamTestMode(true)
    expect(apimesHiddenAgents()).toEqual([])
    expect(isTuiAgentEnabled('antigravity', [])).toBe(true)
    setMesUpstreamTestMode(false)
  })
})
