import { describe, expect, it } from 'vitest'
import {
  mesModelHasBothSections,
  mesModelInitialSection,
  mesModelSection
} from './mes-model-sections'

const row = (value: string, description?: string) => ({
  value,
  label: value,
  ...(description ? { description } : {})
})

describe('mes model sections', () => {
  const rows = [row('a', 'APIMes'), row('b', 'APIMes'), row('c'), row('d', 'DeepSeek')]

  it('shows the two tabs only while both accounts list models', () => {
    expect(mesModelHasBothSections(rows)).toBe(true)
    expect(mesModelHasBothSections(rows.slice(0, 2))).toBe(false)
    expect(mesModelHasBothSections(rows.slice(2))).toBe(false)
  })

  it("opens on the current model's account, else APIMes", () => {
    expect(mesModelInitialSection(rows, 'd')).toBe('own')
    expect(mesModelInitialSection(rows, 'b')).toBe('apimes')
    expect(mesModelInitialSection(rows, undefined)).toBe('apimes')
  })

  it("splits a running DSH chat's unmarked list by its ids (VM 12-12)", () => {
    const live = [
      row('["apimes-messages","claude-haiku-5-5"]'),
      row('["apimes-responses","gpt-6.2-sol"]'),
      row('["deepseek-official","deepseek-v4-flash"]')
    ]
    expect(mesModelHasBothSections(live)).toBe(false)
    expect(mesModelHasBothSections(live, 'dsh')).toBe(true)
    expect(live.map((choice) => mesModelSection(choice, 'dsh'))).toEqual([
      'apimes',
      'apimes',
      'own'
    ])
    expect(mesModelInitialSection(live, '["deepseek-official","deepseek-v4-flash"]', 'dsh')).toBe(
      'own'
    )
  })

  it("reads Codex's own models by their own/ prefix", () => {
    expect(mesModelSection(row('own/gpt-6.2-sol'), 'codex')).toBe('own')
    expect(mesModelSection(row('gpt-6.2-sol'), 'codex')).toBe('apimes')
  })
})
