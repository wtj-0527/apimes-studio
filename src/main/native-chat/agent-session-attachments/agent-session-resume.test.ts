import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, truncate, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import {
  transferFile,
  type Transfer
} from '../../../shared/agent-session/resumable-attachment-transfer'
import { AgentSessionAttachmentStore } from './agent-session-attachment-store'
import { AGENT_SESSION_ATTACHMENT_PART_FILE } from './agent-session-attachment-references'
async function fixture(free = 200000000, byteLength = 100000) {
  const root = await mkdtemp(join(tmpdir(), 'chat-resume-'))
  const store = new AgentSessionAttachmentStore(root, {
    availableBytes: async () => free,
    hasSession: (id) => id === 'chat'
  })
  const callerKey = 'phone'
  const args = {
    callerKey,
    pasteId: randomUUID(),
    sessionId: 'chat',
    name: 'test.zip',
    byteLength,
    resume: true
  }
  const source: Transfer = {
    size: args.byteLength,
    resume: true,
    start: () => store.startUpload(args),
    read: async (_, n) => Buffer.alloc(n, 7).toString('base64'),
    append: async (uploadId, offset, contentBase64) =>
      (await store.appendChunk({ callerKey, uploadId, offset, contentBase64 })).receivedBytes,
    commit: (uploadId) => store.commitUpload({ callerKey, uploadId }),
    abort: (uploadId) => store.abortUpload({ callerKey, uploadId }),
    progress: () => {},
    cancelled: () => false
  }
  return { root, store, args, source, clean: () => rm(root, { recursive: true, force: true }) }
}
it('drains a window after a lost reply and resumes at the host position with a new client', async ({
  onTestFinished
}) => {
  const { source, clean } = await fixture(200000000, 600000)
  onTestFinished(clean)
  const fourth = Promise.withResolvers<void>()
  const progress: number[] = []
  let settled = 0
  const data = Buffer.alloc(600000)
  for (let i = 0; i < data.length; i++) {
    data[i] = i % 251
  }
  const read = async (offset: number, n: number) =>
    data.subarray(offset, offset + n).toString('base64')
  await expect(
    transferFile({
      ...source,
      pipelined: true,
      read,
      progress: (n) => progress.push(n),
      append: async (...args) => {
        const written = await source.append(...args)
        if (written === 131072) {
          fourth.resolve()
        }
        await fourth.promise
        settled++
        if (written === 65536) {
          throw new Error('offline')
        }
        return written
      }
    })
  ).rejects.toThrow('offline')
  expect(settled).toBe(4)
  expect(progress).toEqual([0, 32768])
  const reads: number[] = []
  const stored = await transferFile({
    ...source,
    pipelined: true,
    read: (offset, n) => {
      reads.push(offset)
      return read(offset, n)
    }
  })
  expect(reads[0]).toBe(131072)
  expect((await readFile(stored.path)).equals(data)).toBe(true)
  expect((await transferFile(source)).path).toBe(stored.path)
})
it('publishes acknowledgements in offset order even when the first reply arrives last', async ({
  onTestFinished
}) => {
  const { source, clean } = await fixture(200000000, 100000)
  onTestFinished(clean)
  const last = Promise.withResolvers<void>()
  const progress: number[] = []
  await transferFile({
    ...source,
    pipelined: true,
    progress: (n) => progress.push(n),
    append: async (...args) => {
      const written = await source.append(...args)
      if (written === 32768) {
        await last.promise
      }
      if (written === 100000) {
        last.resolve()
      }
      return written
    }
  })
  expect(progress).toEqual([0, 32768, 65536, 98304, 100000])
})
for (const reason of ['cancel', 'paused']) {
  it(`drains all outstanding writes on ${reason} before teardown`, async ({ onTestFinished }) => {
    const { source, root, clean } = await fixture(200000000, 600000)
    onTestFinished(clean)
    const fourth = Promise.withResolvers<void>()
    let active = 0
    let stop = false
    let abortedAt: number | undefined
    await expect(
      transferFile({
        ...source,
        pipelined: true,
        cancelled: () => stop && reason === 'cancel',
        paused: () => stop && reason === 'paused',
        append: async (...args) => {
          active++
          const written = await source.append(...args)
          if (written === 131072) {
            stop = true
            fourth.resolve()
          }
          await fourth.promise
          active--
          return written
        },
        abort: async (id) => {
          abortedAt = active
          return source.abort(id)
        }
      })
    ).rejects.toThrow(reason)
    expect(active).toBe(0)
    if (reason === 'cancel') {
      expect(abortedAt).toBe(0)
      expect(await readdir(root)).toEqual([])
    } else {
      expect(abortedAt).toBeUndefined()
      expect((await source.start()).receivedBytes).toBe(131072)
      await transferFile({ ...source, pipelined: true })
    }
  })
}
it('keeps one full chunk outstanding when the host lacks pipeline support', async ({
  onTestFinished
}) => {
  const { source, clean } = await fixture(200000000, 800000)
  onTestFinished(clean)
  const offsets: number[] = []
  let active = false
  await transferFile({
    ...source,
    resume: false,
    pipelined: false,
    append: async (...args) => {
      expect(active).toBe(false)
      active = true
      offsets.push(args[1])
      const written = await source.append(...args)
      active = false
      return written
    }
  })
  expect(offsets).toEqual([0, 393216, 786432])
})
it('cancellation removes the partial file and an expired slot restarts visibly', async ({
  onTestFinished
}) => {
  const { source, root, clean } = await fixture()
  onTestFinished(clean)
  await expect(transferFile({ ...source, cancelled: () => true })).rejects.toThrow('cancel')
  expect(await readdir(root)).toEqual([])
  let reset = false
  await transferFile({
    ...source,
    previous: 98304,
    progress: (bytes, restarted) => {
      if (!bytes) {
        reset = restarted
      }
    }
  })
  expect(reset).toBe(true)
})
it('never publishes a truncated file or accepts a deleted chat', async ({ onTestFinished }) => {
  const { source, root, clean, store, args } = await fixture()
  onTestFinished(clean)
  await expect(store.startUpload({ ...args, sessionId: 'gone' })).rejects.toThrow(
    'not on this host'
  )
  await expect(
    transferFile({
      ...source,
      commit: async (id) => {
        await truncate(join(root, id, AGENT_SESSION_ATTACHMENT_PART_FILE), 1)
        return source.commit(id)
      }
    })
  ).rejects.toThrow('incomplete')
})
it('checks free space, legacy and negotiated limits before reading', async ({ onTestFinished }) => {
  const { source, clean } = await fixture(0)
  onTestFinished(clean)
  await expect(transferFile({ ...source, resume: false, size: 50000001 })).rejects.toThrow('legacy')
  await expect(transferFile({ ...source, resume: false, size: 50000000 })).rejects.toThrow('space')
  await expect(transferFile({ ...source, size: 200000001 })).rejects.toThrow('size')
  await expect(transferFile({ ...source, size: 200000000 })).rejects.toThrow('space')
})
