import { describe, expect, it } from 'vitest'
import { parseUpdateRequired, sameUpdateRequired } from './apimes-update-required'

describe('parseUpdateRequired', () => {
  it('reads the requirement from a heartbeat answer', () => {
    expect(
      parseUpdateRequired({ update_required: { reason: 'min_version', min_version: '1.3.0' } })
    ).toEqual({ reason: 'min_version', minVersion: '1.3.0' })
    expect(
      parseUpdateRequired({ update_required: { reason: 'unofficial', min_version: '' } })
    ).toEqual({ reason: 'unofficial', minVersion: '' })
  })

  it('treats a missing or malformed requirement as none', () => {
    expect(parseUpdateRequired(null)).toBeNull()
    expect(parseUpdateRequired({ next_beat_seconds: 300 })).toBeNull()
    expect(parseUpdateRequired({ update_required: null })).toBeNull()
    expect(parseUpdateRequired({ update_required: { reason: 7 } })).toBeNull()
    expect(parseUpdateRequired({ update_required: { reason: ' ' } })).toBeNull()
  })

  it('compares requirements by value', () => {
    const a = { reason: 'min_version', minVersion: '1.3.0' }
    expect(sameUpdateRequired(a, { ...a })).toBe(true)
    expect(sameUpdateRequired(a, { ...a, minVersion: '1.4.0' })).toBe(false)
    expect(sameUpdateRequired(null, null)).toBe(true)
    expect(sameUpdateRequired(a, null)).toBe(false)
  })
})
