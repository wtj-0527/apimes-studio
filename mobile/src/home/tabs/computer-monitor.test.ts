import { afterEach, expect, it, vi } from 'vitest'
import { monitorComputer, volumeSession, type Sample } from './computer-monitor'
import type { OutputVolume } from '../../../../src/shared/diagnostics/output-volume'

afterEach(() => {
  vi.useRealTimers()
})

it('waits for counters before scheduling, accepts pre-disk hosts and stops on disposal or missing methods', async () => {
  vi.useFakeTimers()
  let n = 0
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>())
  const samples: Sample[] = []
  const volumes: unknown[] = []
  const session = monitorComputer(
    {
      sendRequest: async (method) => {
        if (method === 'diagnostics.outputVolume') {
          return { ok: false, id: 'v', error: { code: 'method_not_found', message: 'old' } }
        }
        await gates[n++].promise
        return {
          ok: true,
          id: 'l',
          result: {
            cpuBusyMs: 130 + n * 20,
            cpuTotalMs: 200 + n * 80,
            usedMemory: 16,
            totalMemory: 32
          }
        }
      }
    },
    (sample) => {
      if (typeof sample !== 'string') {
        samples.push(sample)
      }
    },
    (v) => volumes.push(v)
  )
  await vi.advanceTimersByTimeAsync(7000)
  expect(n).toBe(1)
  gates[0].resolve()
  await vi.advanceTimersByTimeAsync(1500)
  gates[1].resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(samples.map((s) => s.cpu)).toEqual([null, 25])
  expect(volumes).toEqual(['update'])
  await vi.advanceTimersByTimeAsync(5000)
  session.stop()
  gates[2].resolve()
  await vi.advanceTimersByTimeAsync(30000)
  expect(samples).toHaveLength(2)
  expect(n).toBe(3)
})

it('coalesces drag steps and ignores stale reads and writes even when release happens mid-request', async () => {
  vi.useFakeTimers()
  const sent: number[] = []
  const published: unknown[] = []
  let finish: (result: OutputVolume) => void = () => {}
  const session = volumeSession(
    ({ level }) =>
      new Promise((resolve) => {
        if (level !== undefined) {
          sent.push(level)
        }
        finish = resolve
      }),
    (v) => published.push(v)
  )
  session.change({ level: 10 }, false)
  finish({ level: 3, muted: false })
  await vi.advanceTimersByTimeAsync(0)
  finish({ level: 10, muted: false })
  session.change({ level: 20 }, false)
  session.change({ level: 25 }, false)
  await vi.advanceTimersByTimeAsync(100)
  expect(sent).toEqual([10])
  await vi.advanceTimersByTimeAsync(50)
  session.change({ level: 42 }, true)
  finish({ level: 25, muted: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(sent).toEqual([10, 25, 42])
  expect(published).toEqual([])
  finish({ level: 42, muted: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(published).toEqual([{ level: 42, muted: false }])
  session.stop()
})
