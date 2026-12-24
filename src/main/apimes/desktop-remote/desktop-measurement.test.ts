import { it, expect } from 'vitest'
import { DesktopMeasurement } from './desktop-measurement'

it('serializes probes, aborts only their own resources, and leaves transport available after failure', async () => {
  const measurement = new DesktopMeasurement()
  const connection = new AbortController()
  let runs = 0
  const control = {
    live: () => !connection.signal.aborted,
    signal: connection.signal,
    probe: async (_route: 'peer' | 'relay', signal: AbortSignal) => {
      runs++
      if (runs === 2) {
        throw new Error('unavailable')
      }
      return new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('closed')))
      )
    }
  }
  const first = measurement.run(control, 'peer', 'a')
  expect(await measurement.run(control, 'relay', 'b')).toBe('busy')
  expect(runs).toBe(1)
  measurement.cancel('a')
  expect(await first).toBe('failed')
  expect(await measurement.run(control, 'peer', 'c')).toBe('failed')
  expect(control.live()).toBe(true)
  expect(await measurement.run({ ...control, probe: undefined }, 'relay', 'd')).toBe('upgrade')
})
