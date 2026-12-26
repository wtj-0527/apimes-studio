import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { session } from './product-session.mts'
import { TerminalInputSequenceLedger } from '../../../src/main/runtime/rpc/methods/terminal/terminal-input-sequence-ledger.ts'
import { FILE_STAGED_SAVE_METHODS } from '../../../src/main/runtime/rpc/methods/files/files-staged-save-methods.ts'
import { StagedFileSaves } from '../../../src/main/runtime/files/staged-file-saves.ts'
import { STAGED_FILE_SAVE_CHUNK_BYTES } from '../../../src/shared/file-write/staged-file-save.ts'
const route = process.argv[2]
assert(['direct', 'peer', 'relay'].includes(route))
const disk = await statfs('/tmp')
assert(disk.bavail * disk.bsize > 4 * 1024 ** 3)
const root = await mkdtemp('/tmp/product-link-')
const store = new StagedFileSaves({ stagingDir: () => join(root, 'staging') })
const target = join(root, 'file')
const limit = 50 * 1024 ** 2
const quick = process.argv.includes('--quick')
const totalBytes = quick ? 2 ** 20 : limit
const ledger = new TerminalInputSequenceLedger()
let tried = 0,
  commits = 0,
  inputs = 0
const stagedFileSaves = {
  begin(owner, params, kind) {
    assert.equal(params.relativePath, 'file')
    return store.begin(owner, { requestedPath: target, realPath: target }, params.totalBytes, kind)
  },
  append: store.append.bind(store),
  async commitUpload(owner, id) {
    tried++
    await store.commitUpload(owner, id, async (path) => path)
    commits++
  }
}
const context = { connectionId: 'test', runtime: { stagedFileSaves } }
const remote = await session(async (method, params) => {
  if (method === 'terminal.sendInput') {
    return ledger.admit('pty', 'test', params.seq, async () => {
      assert.equal(++inputs, params.seq)
      return 'applied'
    })
  }
  const rpc = FILE_STAGED_SAVE_METHODS.find((r) => r.name === method)
  assert(rpc)
  return rpc.handler(rpc.params.parse(params), context)
})
try {
  await remote.change(route)
  const params = { worktree: 'test', relativePath: 'file', totalBytes }
  await assert.rejects(
    remote.call('files.uploadBegin', { ...params, totalBytes: limit + 1 }),
    /50 MiB/
  )
  let seq = 0
  for (let file = 1; file <= (quick ? 1 : 21); file++) {
    const { saveId } = await remote.call('files.uploadBegin', params)
    const expected = createHash('sha256')
    const chunk = Buffer.alloc(STAGED_FILE_SAVE_CHUNK_BYTES, file)
    for (let offset = 0; offset < totalBytes; offset += chunk.length) {
      chunk.writeUInt32LE(offset)
      const block = chunk.subarray(0, totalBytes - offset)
      expected.update(block)
      const pending = [
        remote.call('files.saveChunk', { saveId, offset, contentBase64: block.toString('base64') })
      ]
      if (offset % (chunk.length * 4) === 0) {
        pending.push(
          remote
            .call('terminal.sendInput', { seq: ++seq })
            .then((r) => assert.equal(r.appliedSeq, seq))
        )
      }
      if (file === 1 && offset === chunk.length) {
        pending.push(remote.change(route === 'direct' ? 'peer' : 'direct'))
      }
      if (file === 1 && offset === 2 * chunk.length) {
        pending.push(remote.change(route, true))
      }
      await Promise.all(pending)
    }
    await remote.call('files.uploadCommit', { saveId })
    const digest = createHash('sha256')
    for await (const bytes of createReadStream(target)) {
      digest.update(bytes)
    }
    assert.equal(digest.digest('hex'), expected.digest('hex'))
    assert.equal(commits, file)
    assert.equal(tried, file)
    assert.equal(inputs, seq)
    await rm(target)
    console.log(
      JSON.stringify({
        route,
        file,
        totalBytes,
        inputs,
        commits,
        verified: true,
        ...remote.stats()
      })
    )
  }
  assert.equal(remote.stats().disconnects, 2)
  if (!quick) {
    assert(remote.stats().renewals > 2 && remote.stats().leases > 2)
  }
} finally {
  remote.close()
  await store.abortConnection('test')
  await rm(root, { recursive: true, force: true })
}
