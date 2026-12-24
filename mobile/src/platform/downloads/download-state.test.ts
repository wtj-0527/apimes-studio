import { expect, it } from 'vitest'
import { DownloadQueue, resumeOffset } from './download-state'
import { readChunksInWindow } from '../../files/media/mobile-media-chunk-window'
import { attachmentBase64Ranges } from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'

it('resumes at the exact disk boundary without wrapping a 2 GiB file', async () => {
  const ranges: number[] = []
  await readChunksInWindow({
    size: 2147483648,
    start: resumeOffset(2147483648, 'a', 'a', 2147483645),
    chunkBytes: 2,
    window: 4,
    signal: new AbortController().signal,
    readChunk: async (offset, length) => {
      ranges.push(offset)
      return new Uint8Array(length)
    },
    onBytes: () => {}
  })
  expect(ranges).toEqual([2147483645, 2147483647])
  expect(resumeOffset(2147483648, 'a', 'b', 2147483645)).toBe(0)
  expect(resumeOffset(3, 'a', 'a', 5)).toBe(0)
  expect(() => resumeOffset(2147483649, 'a', 'a', 0)).toThrow()
})

it('waits for the previous writer to close before handoff and drops duplicate or cancelled jobs', async () => {
  const log: string[] = []
  const queue = new DownloadQueue<{ id: string; key: string }>(
    () => {},
    (error) => {
      throw error
    }
  )
  const a = queue.add({ id: 'a', key: 'one' })
  expect(queue.add({ id: 'b', key: 'one' })).toBe(a)
  const b = queue.add({ id: 'c', key: 'two' })
  queue.handoff(async (task, signal) => {
    log.push(task.id)
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    await Promise.resolve()
    log.push('closed')
  })
  queue.remove(b)
  await new Promise<void>((resolve) =>
    queue.handoff(async (task) => {
      log.push(task.key)
      queue.remove(task)
      resolve()
    })
  )
  expect(log).toEqual(['a', 'closed', 'one'])
  expect(queue.tasks).toEqual([])
})

it('re-probes after a broken connection and pins the remaining range to the same snapshot', async () => {
  const snapshot = 'a'.repeat(64)
  const requests: number[] = []
  let disk = 0
  let fail = true
  async function run() {
    for await (const range of attachmentBase64Ranges(
      async (r) => {
        requests.push(r.offset)
        if (r.offset === 262143 && fail) {
          throw new Error('offline')
        }
        if (r.offset === 262143) {
          expect(r.expectedSnapshot).toBe(snapshot)
        }
        const n = r.length === 1 ? 1 : r.offset === 0 ? 262143 : 3
        return {
          size: 262146,
          snapshot,
          contentBase64: n === 1 ? 'YQ==' : 'YWJj'.repeat(n / 3),
          bytesRead: n,
          eof: r.offset === 262143
        }
      },
      'file',
      262146,
      { resume: (size, stamp) => resumeOffset(size, stamp, snapshot, disk) }
    )) {
      disk = range.offset
    }
  }
  await expect(run()).rejects.toThrow('offline')
  fail = false
  await run()
  expect(requests).toEqual([0, 0, 262143, 0, 262143])
  expect(disk).toBe(262146)
})
