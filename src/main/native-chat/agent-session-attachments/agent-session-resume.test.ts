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
async function fixture(free = 200000000) {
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
    byteLength: 100000,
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
it('resumes after a lost acknowledgement with a fresh client, then replays commit', async ({
  onTestFinished
}) => {
  const { source, clean } = await fixture()
  onTestFinished(clean)
  await expect(
    transferFile({
      ...source,
      append: async (...a) => {
        await source.append(...a)
        throw new Error('offline')
      }
    })
  ).rejects.toThrow('offline')
  const reads: number[] = []
  const stored = await transferFile({
    ...source,
    read: (offset, n) => {
      reads.push(offset)
      return source.read(offset, n)
    }
  })
  expect(reads).toEqual([98304])
  expect((await readFile(stored.path)).equals(Buffer.alloc(100000, 7))).toBe(true)
  expect((await transferFile(source)).path).toBe(stored.path)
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
