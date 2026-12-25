import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { computerName, computerVersion, newerTarget } from './computer-display'
import { canMeasure, NetworkGesture, outgoingComputers } from './network-state'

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
it('toggles every five taps and restarts after a gap over 600 ms', () => {
  const gesture = new NetworkGesture()
  const tap = (time: number) => gesture.tap(time)
  expect([0, 600, 1200, 1800, 2400].map(tap)).toEqual([false, false, false, false, true])
  expect([2410, 2420, 2430, 2440, 3041].map(tap)).toEqual([false, false, false, false, false])
  expect([3050, 3060, 3070, 3080].map(tap)).toEqual([false, false, false, true])
})
it('only measures connected outgoing computers', () => {
  expect(canMeasure({ route: 'peer' })).toBe(false)
  expect(canMeasure({ environmentId: 'a' })).toBe(false)
  expect(canMeasure({ environmentId: 'a', route: 'peer', connecting: true })).toBe(false)
  expect(canMeasure({ environmentId: 'a', route: 'direct' })).toBe(true)
})

it('keeps incoming grants out of network controls without removing access records', () => {
  const grants = [
    { id: 'viewer', online: true, route: 'direct' as const },
    { id: 'host', environmentId: 'remote' }
  ]
  expect(outgoingComputers(grants)).toEqual([{ id: 'host', environmentId: 'remote' }])
  expect(outgoingComputers(grants.slice(0, 1))).toEqual([])
  expect(grants).toHaveLength(2)
})
