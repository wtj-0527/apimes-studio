import { expect, it } from 'vitest'
import { createDownloadScreenLock } from './download-screen-lock'

it('keeps overlapping transfers awake until the last release even after a late abort cleanup', async () => {
  const held = new Set(['orca-microphone'])
  const hold = createDownloadScreenLock({
    activate: async (tag) => {
      held.add(tag)
    },
    deactivate: async (tag) => {
      held.delete(tag)
    }
  })
  const first = new AbortController()
  const finish = hold(first.signal)
  const second = new AbortController()
  hold(second.signal)
  first.abort()
  finish()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect([...held]).toEqual(['orca-microphone', 'apimes-file-download'])
  second.abort()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect([...held]).toEqual(['orca-microphone'])
})

it('recovers after failed activation and releases a completed transfer', async () => {
  let attempts = 0
  let held = false
  const hold = createDownloadScreenLock({
    activate: async () => {
      if (++attempts === 1) {
        throw new Error('unavailable')
      }
      held = true
    },
    deactivate: async () => {
      held = false
    }
  })
  hold(new AbortController().signal)()
  const finish = hold(new AbortController().signal)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(held).toBe(true)
  finish()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(held).toBe(false)
})
