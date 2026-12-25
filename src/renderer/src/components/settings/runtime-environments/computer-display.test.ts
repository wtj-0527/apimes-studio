import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { computerName, computerVersion, newerTarget } from './computer-display'
import { NetworkGesture } from './network-state'

it('keeps explicit names while upgrading legacy discovery labels', () => {
  expect(computerName('Mac.lan', 'Amber Air', 'Mac.lan')).toBe('Amber Air')
  expect(computerName('Amber-Air.local')).toBe('Amber Air')
  expect(computerName('Workshop.local', 'Amber Air', 'Mac.lan')).toBe('Workshop.local')
  expect(computerName('Workshop', 'Amber Air', 'Workshop')).toBe('Amber Air')
  expect(computerName('bogon', 'localhost', 'bogon', 'darwin')).toBe('Mac computer')
  expect(computerName('::1')).toBe('Computer')
})
it('separates builds from stable releases and requires a verified newer target', () => {
  expect(computerVersion('0.0.4-nightly.309', translate)).toBe('Preview 0.0.4 (309)')
  expect(computerVersion('0.0.4', translate)).toBe('Stable 0.0.4')
  expect(computerVersion(null, translate)).toBeNull()
  expect(newerTarget('0.0.4-nightly.309', '0.0.4')).toBe('0.0.4')
  expect(newerTarget('0.0.4', '0.0.4-nightly.309')).toBeNull()
  expect(newerTarget('0.0.4', '0.0.4')).toBeNull()
  expect(newerTarget('0.0.3', null)).toBeNull()
  expect(newerTarget('unknown', '0.0.4')).toBeNull()
})
it('requires five consecutive activations of one route and resets on close', () => {
  const gesture = new NetworkGesture()
  const tap = (time: number) => gesture.tap({ id: 'a', environmentId: 'a', route: 'peer' }, time)
  expect([0, 600, 1200, 1800].map(tap)).toEqual([false, false, false, false])
  expect(tap(2400)).toBe(true)
  gesture.reset()
  expect([2410, 2420, 2430, 2440, 3041].map(tap)).toEqual([false, false, false, false, false])
  expect([3050, 3060, 3070, 3080].map(tap)).toEqual([false, false, false, true])
  expect(gesture.tap({ id: 'b', environmentId: 'b', route: 'peer' }, 3090)).toBe(false)
})

it.each(['relay', 'direct', 'peer'] as const)(
  'unlocks diagnostics while connected by %s',
  (route) => {
    const gesture = new NetworkGesture()
    const taps = (online: boolean) =>
      [1, 2, 3, 4, 5].map((i) =>
        gesture.tap({ id: 'a', environmentId: 'desk', route: online ? route : undefined }, 100 * i)
      )
    expect(taps(false)).toEqual([false, false, false, false, false])
    expect(taps(true)).toEqual([false, false, false, false, true])
  }
)
