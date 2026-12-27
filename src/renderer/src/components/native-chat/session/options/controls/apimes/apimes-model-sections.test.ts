import { describe, expect, it } from 'vitest'
import { classifyAgentModels } from '../../../../../../../../shared/agent-session/options/model-catalog/legacy-agent-models'
import { setApimesUpstreamTestMode } from '../../../../../../../../shared/branding/apimes-fork-mode'
import {
  apimesModelHasBothSections,
  apimesModelInitialSection,
  apimesModelSection,
  apimesModelTabbed,
  apimesModelTabRows
} from './apimes-model-sections'

const row = (value: string, description?: string) => ({
  value,
  label: value,
  ...(description ? { description } : {})
})

describe('apimes model sections', () => {
  const rows = [row('a', 'APIMes'), row('b', 'APIMes'), row('c'), row('d', 'DeepSeek')]

  it('shows the two tabs only while both accounts list models', () => {
    expect(apimesModelHasBothSections(rows)).toBe(true)
    expect(apimesModelHasBothSections(rows.slice(0, 2))).toBe(false)
    expect(apimesModelHasBothSections(rows.slice(2))).toBe(false)
  })

  it("opens on the current model's account, else APIMes", () => {
    expect(apimesModelInitialSection(rows, 'd')).toBe('own')
    expect(apimesModelInitialSection(rows, 'b')).toBe('apimes')
    expect(apimesModelInitialSection(rows, undefined)).toBe('apimes')
  })

  it("splits a running DSH chat's unmarked list by its ids (VM 12-12)", () => {
    const live = [
      row('["apimes-messages","claude-haiku-5-5"]'),
      row('["apimes-responses","gpt-6.2-sol"]'),
      row('["deepseek-official","deepseek-v4-flash"]')
    ]
    expect(apimesModelHasBothSections(live)).toBe(false)
    expect(apimesModelHasBothSections(live, 'dsh')).toBe(true)
    expect(live.map((choice) => apimesModelSection(choice, 'dsh'))).toEqual([
      'apimes',
      'apimes',
      'own'
    ])
    expect(
      apimesModelInitialSection(live, '["deepseek-official","deepseek-v4-flash"]', 'dsh')
    ).toBe('own')
  })

  it("reads Codex's own/ rows as its own, and an unmarked bare id too (signed out of APIMes)", () => {
    expect(apimesModelSection(row('own/gpt-6.2-sol'), 'codex')).toBe('own')
    expect(apimesModelSection(row('gpt-6.2-sol'), 'codex')).toBe('own')
    expect(apimesModelSection(row('gpt-6.2-sol', 'APIMes'), 'codex')).toBe('apimes')
  })

  it('gives each account tab only its own models, and Frequent both', () => {
    const values = (tab: 'frequent' | 'apimes' | 'own') =>
      apimesModelTabRows(rows, tab).map((choice) => choice.value)
    expect(values('apimes')).toEqual(['a', 'b'])
    expect(values('own')).toEqual(['c', 'd'])
    expect(values('frequent')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('calls a model older by the versions its own account lists', () => {
    const { legacy, hidden } = classifyAgentModels('codex', [
      { id: 'gpt-6.1-sol' },
      { id: 'gpt-6.2-sol' },
      { id: 'own/gpt-6-sol' },
      { id: 'own/gpt-6.1-sol' }
    ])
    expect([...legacy]).toEqual(['gpt-6.1-sol', 'own/gpt-6-sol'])
    expect([...hidden]).toEqual([])
  })

  it('always shows both tabs for an agent APIMes routes, else only with both accounts', () => {
    setApimesUpstreamTestMode(false)
    try {
      expect(apimesModelTabbed([row('claude-opus-5-5', 'APIMes')], 'claude')).toBe(true)
      expect(apimesModelTabbed([], 'dsh')).toBe(true)
      expect(apimesModelTabbed([row('x')], 'droid')).toBe(false)
      expect(apimesModelTabbed(rows)).toBe(true)
    } finally {
      setApimesUpstreamTestMode(true)
    }
    expect(apimesModelTabbed([], 'claude')).toBe(false)
  })

  it('opens on the only account with models', () => {
    expect(apimesModelInitialSection([row('own/opus')], undefined, 'claude')).toBe('own')
    expect(apimesModelInitialSection([], undefined, 'claude')).toBe('apimes')
  })
})
