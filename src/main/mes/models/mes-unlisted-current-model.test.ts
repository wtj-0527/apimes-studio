import { afterEach, beforeEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { structuredAgentSessionCapabilityView } from '../../native-chat/agent-session-wire/options/structured-agent-session-option-models'
import { mesUnlistedCurrentModel } from './mes-unlisted-current-model'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

it('a signed-out Grok, its listing emptied by Mes, offers no Auto row', () => {
  const view = structuredAgentSessionCapabilityView('grok', { models: [] }, 'auto')
  expect(view.models).toEqual([])
})

it('a listing that names models still keeps the running model beside them', () => {
  const listed: AgentSessionModelOption = {
    id: 'apimes/gpt-5',
    label: 'GPT-5',
    description: '',
    isDefault: true,
    efforts: [],
    effortsKnown: false
  }
  const view = structuredAgentSessionCapabilityView('grok', { models: [listed] }, 'auto')
  expect(view.models.map((row) => row.id)).toEqual(['apimes/gpt-5', 'auto'])
})

it('upstream keeps the unlisted running model', () => {
  setMesUpstreamTestMode(true)
  expect(mesUnlistedCurrentModel([], 'auto')).toBe('auto')
  setMesUpstreamTestMode(false)
  expect(mesUnlistedCurrentModel([], 'auto')).toBeUndefined()
})
