import { describe, expect, it } from 'vitest'
import { mesModelHasBothSections, mesModelInitialSection } from './mes-model-sections'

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
})
