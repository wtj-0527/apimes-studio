import { describe, expect, it } from 'vitest'
import { mesModelSectionStarts } from './mes-model-sections'

const row = (value: string, description?: string) => ({
  value,
  label: value,
  ...(description ? { description } : {})
})

describe('mesModelSectionStarts', () => {
  const rows = [row('a', 'APIMes'), row('b', 'APIMes'), row('c'), row('d', 'DeepSeek')]

  it('heads the first shown row of each account while both are shown', () => {
    expect([...mesModelSectionStarts(rows, () => true)]).toEqual([
      ['a', 'apimes'],
      ['c', 'own']
    ])
    expect([...mesModelSectionStarts(rows, (choice) => choice.value !== 'a')]).toEqual([
      ['b', 'apimes'],
      ['c', 'own']
    ])
  })

  it('heads nothing when the rows shown are one account only', () => {
    expect(mesModelSectionStarts(rows.slice(0, 2), () => true).size).toBe(0)
    expect(mesModelSectionStarts(rows, (choice) => choice.value === 'd').size).toBe(0)
  })
})
