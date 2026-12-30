import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SharedControlAppHeartbeat } from './remote-runtime-shared-control-app-heartbeat'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** A ready connection whose host answers no probe in time. */
function silentHost() {
  const ended: number[] = []
  const heartbeat = new SharedControlAppHeartbeat(
    {},
    {
      probe: (timeoutMs) =>
        new Promise((_resolve, reject) =>
          setTimeout(
            () => reject(Object.assign(new Error('late'), { code: 'runtime_timeout' })),
            timeoutMs
          )
        ),
      isCurrent: () => ended.length === 0,
      shouldProbe: () => true,
      onUnresponsive: (generation) => void ended.push(generation),
      onRecovered: () => {}
    }
  )
  heartbeat.start(1)
  return { heartbeat, ended }
}

it('keeps a connection whose one large reply takes minutes to arrive', async () => {
  const { heartbeat, ended } = silentHost()
  // 3 KB a second, as measured; no whole frame in three minutes.
  for (let second = 0; second < 180; second++) {
    heartbeat.noteBytes(3 * 1024)
    await vi.advanceTimersByTimeAsync(1_000)
  }
  expect(ended).toEqual([])
  await vi.advanceTimersByTimeAsync(90_000)
  expect(ended).toEqual([1])
})

it('still ends one where only a relay in between is alive', async () => {
  const { heartbeat, ended } = silentHost()
  for (let second = 0; second < 90; second++) {
    heartbeat.noteBytes(100)
    await vi.advanceTimersByTimeAsync(1_000)
  }
  expect(ended).toEqual([1])
})
