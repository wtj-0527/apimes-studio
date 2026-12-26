import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { StagedFileSaves } from '../../../src/main/runtime/files/staged-file-saves.ts'
import {
  STAGED_FILE_SAVE_LIMITS,
  STAGED_FILE_SAVE_CHUNK_BYTES
} from '../../../src/shared/file-write/staged-file-save.ts'
import { FileSaveBegin } from '../../../src/shared/rpc-contract/filesystem/files-staged-save-params.ts'
import { DesktopDelivery } from '../../../src/main/apimes/desktop-remote/desktop-delivery.ts'
const gib = 1024 ** 3
const size = process.argv.includes('--quick') ? 2 ** 22 : gib
const limits = { ...STAGED_FILE_SAVE_LIMITS, maxBytesPerSave: gib, maxBytesPerConnection: gib }
const params = { worktree: 'fixture', relativePath: 'file', totalBytes: 50 * 1024 ** 2, limits }
assert(!('limits' in FileSaveBegin.parse(params)))
assert(!FileSaveBegin.safeParse({ ...params, totalBytes: params.totalBytes + 1 }).success)
async function run(fault: string) {
  const disk = await statfs('/tmp')
  assert(disk.bavail * disk.bsize > 4 * gib)
  const root = await mkdtemp('/tmp/link-staging-')
  const target = join(root, 'payload')
  const store = new StagedFileSaves({ stagingDir: () => join(root, 'private'), limits })
  const { saveId } = await store.begin(
    'fixture',
    { requestedPath: target, realPath: target },
    size,
    'upload'
  )
  const fail = () => {
    throw new Error('unexpected delivery loss')
  }
  let committed = 0,
    offset = 0,
    dropped = false
  let ack = Promise.withResolvers<void>()
  const client = new DesktopDelivery('device', () => ack.resolve(), fail)
  const host = new DesktopDelivery(
    'host',
    (body) => {
      void receive(body).catch(ack.reject)
    },
    fail
  )
  let generation = 0
  function attach() {
    const current = ++generation
    host.attach(
      client.cursor,
      (frame) =>
        queueMicrotask(() => {
          if (generation === current) {
            client.receive(frame)
          }
        }),
      () => false
    )
    client.attach(
      host.cursor,
      (frame) =>
        queueMicrotask(() => {
          if (generation === current) {
            host.receive(frame)
          }
        }),
      () => false
    )
  }
  function disconnect() {
    assert(!dropped)
    dropped = true
    generation++
    host.detach()
    client.detach()
    setImmediate(attach)
  }
  async function receive(body: string | Uint8Array) {
    if (typeof body === 'string') {
      committed++
      await store.commitUpload('fixture', saveId, async (path) => {
        if (fault === 'during') {
          disconnect()
        }
        return path
      })
    } else {
      await store.append('fixture', saveId, offset, Buffer.from(body))
      offset += body.length
    }
    assert(host.send(JSON.stringify({ id: 'commit', ok: true })))
    if (typeof body === 'string' && fault === 'receipt') {
      disconnect()
    }
  }
  try {
    attach()
    const source = createHash('sha256')
    const chunk = Buffer.alloc(STAGED_FILE_SAVE_CHUNK_BYTES)
    for (let start = 0; start < size; start += chunk.length) {
      chunk.writeUInt32LE(start)
      const block = chunk.subarray(0, size - start)
      source.update(block)
      ack = Promise.withResolvers<void>()
      assert(client.send(block))
      await ack.promise
    }
    ack = Promise.withResolvers<void>()
    assert(client.send('{"id":"commit","method":"files.uploadCommit"}'))
    if (fault === 'before') {
      disconnect()
    }
    await ack.promise
    const result = createHash('sha256')
    for await (const bytes of createReadStream(target)) {
      result.update(bytes)
    }
    assert.equal(result.digest('hex'), source.digest('hex'))
    assert(dropped && committed === 1 && offset === size)
    console.log(JSON.stringify({ fault, size, committed, verified: true }))
  } finally {
    client.close()
    host.close()
    await store.abortConnection('fixture')
    await rm(root, { recursive: true, force: true })
  }
}
for (const fault of ['before', 'during', 'receipt']) {
  await run(fault)
}
