import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import { effortOnModelPick } from './apimes-effort-on-model-pick'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const levels = (...values: string[]) => values.map((value) => ({ value, label: value }))
const models: AgentSessionModelOption[] = [
  {
    id: 'gpt-6.2-sol',
    label: 'GPT',
    isDefault: false,
    efforts: levels('low', 'medium', 'high', 'xhigh', 'max', 'ultra')
  },
  {
    id: 'claude-opus-5-5',
    label: 'Opus',
    isDefault: false,
    efforts: levels('low', 'medium', 'high', 'xhigh', 'max')
  },
  { id: 'deepseek-v5', label: 'DeepSeek', isDefault: false, efforts: [] },
  {
    id: 'mini',
    label: 'Mini',
    isDefault: false,
    efforts: levels('low', 'medium'),
    defaultEffort: 'medium'
  }
]

describe('effortOnModelPick', () => {
  it('moves Ultra to the highest level a Claude model offers', () => {
    expect(
      effortOnModelPick({ model: 'claude-opus-5-5', effort: 'ultra' }, 'claude-opus-5-5', models)
    ).toEqual({ model: 'claude-opus-5-5', effort: 'max' })
  })

  it('keeps an effort the new model offers', () => {
    expect(
      effortOnModelPick({ model: 'gpt-6.2-sol', effort: 'high' }, 'gpt-6.2-sol', models)
    ).toEqual({ model: 'gpt-6.2-sol', effort: 'high' })
  })

  it("drops the effort for a model with no levels, so the agent's default applies", () => {
    expect(
      effortOnModelPick({ model: 'deepseek-v5', effort: 'ultra' }, 'deepseek-v5', models)
    ).toEqual({ model: 'deepseek-v5' })
  })

  it("falls back to the model's default when no lower level exists", () => {
    expect(effortOnModelPick({ model: 'mini', effort: 'minimal' }, 'mini', models)).toEqual({
      model: 'mini',
      effort: 'medium'
    })
  })

  it('leaves the options alone without catalog evidence or in upstream suites', () => {
    const options = { model: 'claude-opus-5-5', effort: 'ultra' }
    expect(effortOnModelPick(options, 'claude-opus-5-5', undefined)).toEqual(options)
    expect(effortOnModelPick(options, 'unknown-model', models)).toEqual(options)
    setApimesUpstreamTestMode(true)
    expect(effortOnModelPick(options, 'claude-opus-5-5', models)).toEqual(options)
  })
})
