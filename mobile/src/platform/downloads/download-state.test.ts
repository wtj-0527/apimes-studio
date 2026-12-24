import { expect, it, vi } from 'vitest'
import { RpcClientReconnectSchedule } from '../../transport/rpc/rpc-client-reconnect-schedule'
import { recordSocketDeadlineAppState } from '../../transport/connection/socket-deadline-clock'
import { DownloadQueue, resumeOffset, checkedOffset, verifyDownloadHost } from './download-state'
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
    (_task, error) => {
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

it('checks free space for the suffix only when the persisted identity still matches', () => {
  const identity = JSON.stringify([1000, 12345, 12346])
  expect(checkedOffset(1000, identity, '[1000,12345,12346]', 900, 100)).toBe(900)
  expect(() => checkedOffset(1000, identity, '[1000,12345,12346]', 900, 99)).toThrow('ENOSPC')
  expect(() => checkedOffset(1000, identity, '[1000,12345,12344]', 900, 100)).toThrow('ENOSPC')
})
it('does not use cached authorization if secure storage is locked or the pairing is gone or replaced', () => {
  expect(verifyDownloadHost('a', 'a', null, 'old')).toBe(false)
  expect(verifyDownloadHost('a', undefined, 'old', 'old')).toBe(false)
  expect(verifyDownloadHost('a', 'b', 'old', 'old')).toBe(false)
  expect(verifyDownloadHost('a', 'a', 'new', 'old')).toBe(false)
})
it('only an active download may reconnect beyond background grace', () => {
  vi.useFakeTimers()
  const lease = new AbortController()
  const dials: string[] = []
  function reconnect(name: string, downloadSignal?: AbortSignal) {
    return new RpcClientReconnectSchedule({
      tailnetEndpoint: false,
      downloadSignal,
      openConnection: () => {
        dials.push(name)
      },
      emitLog: () => {},
      rejectConnectWaiters: () => {}
    })
  }
  try {
    recordSocketDeadlineAppState('background')
    vi.advanceTimersByTime(35000)
    reconnect('ordinary').schedule()
    const transfer = reconnect('download', lease.signal)
    transfer.schedule()
    vi.advanceTimersByTime(2000)
    transfer.schedule()
    lease.abort()
    vi.advanceTimersByTime(60000)
    expect(dials).toEqual(['download'])
  } finally {
    recordSocketDeadlineAppState('active')
    vi.useRealTimers()
  }
})
