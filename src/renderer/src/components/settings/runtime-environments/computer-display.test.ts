import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { computerName, computerVersion, newerTarget } from './computer-display'
import { NetworkGesture } from './network-state'

it('keeps explicit names while upgrading legacy discovery labels', () => {
  expect(computerName('Mac.lan', 'Amber Air', 'Mac.lan')).toBe('Amber Air')
  expect(computerName('Amber-Air.local')).toBe('Amber Air')
  expect(computerName('Workshop.local', 'Amber Air', 'Mac.lan')).toBe('Workshop.local')
  expect(computerName('Workshop', 'Amber Air')).toBe('Workshop')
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
  const tap = (time: number) => gesture.tap('a', time)
  expect([0, 600, 1200, 1800].map(tap)).toEqual([false, false, false, false])
  expect(tap(2400)).toBe(true)
  gesture.reset()
  expect([2410, 2420, 2430, 2440, 3041].map(tap)).toEqual([false, false, false, false, false])
  expect([3050, 3060, 3070, 3080].map(tap)).toEqual([false, false, false, true])
  expect(gesture.tap('b', 3090)).toBe(false)
})
