import { describe, expect, it } from 'vitest'
import { createVersionPolicyGate, policyMinimum, requiredMinimum } from './apimes-version-policy'

describe('APIMes version policy', () => {
  it('reads the minimum of its own platform', () => {
    const body = { min_android: '0.0.75', min_ios: '0.0.70', min_desktop_stable: '1.4.0' }
    expect(policyMinimum(body, 'android')).toBe('0.0.75')
    expect(policyMinimum(body, 'ios')).toBe('0.0.70')
    expect(policyMinimum({ min_android: '' }, 'android')).toBeNull()
    expect(policyMinimum({ min_android: 'latest' }, 'android')).toBeNull()
    expect(policyMinimum(null, 'android')).toBeNull()
  })

  it('requires an update only below the minimum', () => {
    expect(requiredMinimum('0.0.75', '0.0.74')).toBe('0.0.75')
    expect(requiredMinimum('0.0.75', '0.0.75')).toBeNull()
    expect(requiredMinimum('0.0.75', '0.0.100')).toBeNull()
    expect(requiredMinimum(null, '0.0.1')).toBeNull()
    expect(requiredMinimum('0.0.75', null)).toBeNull()
  })

  it('checks on start and on foreground, and keeps the last answer when offline', async () => {
    const replies: (Record<string, string> | Error)[] = [
      { min_android: '0.0.75' },
      new Error('offline'),
      { min_android: '' }
    ]
    let foreground: (() => void) | null = null
    let now = 0
    const fetchStub: typeof fetch = async () => {
      const next = replies.shift()!
      if (next instanceof Error) {
        throw next
      }
      return new Response(JSON.stringify(next), { status: 200 })
    }
    const gate = createVersionPolicyGate({
      platform: 'android',
      installedVersion: '0.0.74',
      now: () => now,
      fetch: fetchStub,
      subscribeForeground: (run) => {
        foreground = run
        return () => {}
      }
    })
    const seen: (string | null)[] = []
    gate.subscribe(() => seen.push(gate.getSnapshot()))
    gate.start()
    await gate.check()
    expect(gate.getSnapshot()).toBe('0.0.75')

    // Too soon after the last check: no request.
    foreground!()
    expect(replies).toHaveLength(2)
    now = 10 * 60_000
    foreground!()
    await gate.check()
    expect(gate.getSnapshot()).toBe('0.0.75')
    await gate.check()
    expect(gate.getSnapshot()).toBeNull()
    expect(seen).toEqual(['0.0.75', null])
  })
})
