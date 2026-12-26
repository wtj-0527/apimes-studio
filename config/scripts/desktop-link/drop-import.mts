import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, realpath, rm, statfs, open, readdir, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { session } from './product-session.mts'
import { setAppEnvironment } from '../../../src/shared/app-lifecycle/app-environment.ts'
import { stageOneSourceForRuntimeUpload } from '../../../src/main/ipc/filesystem/imports/filesystem-runtime-upload-staging.ts'
import { streamExternalFileSlices } from '../../../src/main/ipc/runtime-transfers/runtime-upload-file-stream.ts'
import { REMOTE_IMPORT_MAX_FILE_BYTES } from '../../../src/main/ipc/runtime-transfers/runtime-import-limits.ts'
import { RuntimeFileMutations } from '../../../src/main/runtime/files/file-mutations.ts'
import { FILE_MUTATION_METHODS } from '../../../src/main/runtime/rpc/methods/files/files-mutation-methods.ts'
import { TerminalInputSequenceLedger } from '../../../src/main/runtime/rpc/methods/terminal/terminal-input-sequence-ledger.ts'
import { runtimeSiblingTempPath } from '../../../src/renderer/src/runtime/files/runtime-sibling-temp-path.ts'
const route = process.argv[2]
assert(['relay', 'peer', 'direct'].includes(route))
const limited = process.argv.includes('--limited')
const quick = process.argv.includes('--quick')
const size = quick ? 2 ** 20 : limited ? 100 * 1024 ** 2 : 1024 ** 3
const disk = await statfs('/tmp')
assert(disk.bavail * disk.bsize > 6 * 1024 ** 3)
const root = await realpath(await mkdtemp('/tmp/desktop-drop-'))
setAppEnvironment({ getPath: () => root })
const folder = join(root, 'workspace')
await mkdir(folder)
const store = {
  getSettings: () => ({ floatingTerminalCwd: folder, floatingTerminalTrustedCwds: [folder] }),
  getRepos: () => [],
  getAllWorktreeMeta: () => ({}),
  getProjects: () => [],
  getProjectGroups: () => [],
  getFolderWorkspaces: () => [{ id: 'folder:test', folderPath: folder, projectGroupId: 'test' }]
}
const runtime = new RuntimeFileMutations({
  requireStore: () => store,
  resolveRuntimeFileTarget: async () => ({
    worktree: { path: folder, id: 'folder:test' },
    executionHostId: 'local'
  })
})
const ledger = new TerminalInputSequenceLedger()
let inputs = 0,
  seq = 0,
  commits = 0,
  interrupted = 0
const wire = await session(
  async (method, params) => {
    if (method === 'terminal.sendInput') {
      return ledger.admit('pty', 'test', params.seq, async () => {
        assert.equal(++inputs, params.seq)
        return 'applied'
      })
    }
    const rpc = FILE_MUTATION_METHODS.find((r) => r.name === method)
    assert(rpc)
    const result = await rpc.handler(rpc.params.parse(params), { runtime })
    if (method === 'files.commitUpload') {
      commits++
    }
    return result
  },
  limited ? 3 : 120
)
async function digest(file: string) {
  const h = createHash('sha256')
  for await (const bytes of createReadStream(file)) {
    h.update(bytes)
  }
  return h.digest('hex')
}
try {
  await wire.change(route)
  const source = join(root, 'source')
  const file = await open(source, 'wx')
  try {
    await file.truncate(size)
    for (let offset = 0; offset < size; offset += 2 ** 18) {
      await file.write(Buffer.from(String(offset)), 0, String(offset).length, offset)
    }
  } finally {
    await file.close()
  }
  const staged = await stageOneSourceForRuntimeUpload(source)
  assert.equal(staged.status, 'staged')
  const finalRelativePath = 'destination'
  const tempRelativePath = runtimeSiblingTempPath(finalRelativePath, 'upload')
  const worktree = 'folder:test'
  let chunks = 0
  await streamExternalFileSlices({
    sourceRootPath: source,
    entryRelativePath: '',
    expected: staged.entries[0],
    maxFileBytes: REMOTE_IMPORT_MAX_FILE_BYTES,
    limitLabel: 'remote import',
    async writeSlice(bytes, offset, createMode) {
      const calls = [
        wire.call('files.writeBase64Chunk', {
          worktree,
          expectedExecutionHostId: 'local',
          relativePath: tempRelativePath,
          contentBase64: bytes.toString('base64'),
          append: offset > 0,
          createMode
        })
      ]
      if (++chunks % 4 === 1) {
        calls.push(
          wire
            .call('terminal.sendInput', { seq: ++seq })
            .then((r) => assert.equal(r.appliedSeq, seq))
        )
      }
      if (!interrupted && offset >= size / 2) {
        interrupted++
        calls.push(wire.change(route, true))
      }
      await Promise.all(calls)
      if (chunks % 128 === 0) {
        console.log(JSON.stringify({ route, offset, inputs, ...wire.stats() }))
      }
    }
  })
  const before = wire.change(route, true)
  const receipt = Promise.withResolvers<void>()
  wire.interruptReceipt(() => void wire.change(route, true).then(receipt.resolve, receipt.reject))
  await Promise.all([
    before,
    wire.call('files.commitUpload', {
      worktree,
      expectedExecutionHostId: 'local',
      tempRelativePath,
      finalRelativePath
    }),
    receipt.promise
  ])
  assert.equal(commits, 1)
  assert.equal(inputs, seq)
  assert.equal(wire.stats().disconnects, 6)
  assert.deepEqual(await readdir(folder), [finalRelativePath])
  assert.equal(await digest(source), await digest(join(folder, finalRelativePath)))
  if (!quick) {
    assert(wire.stats().leases > 2 && wire.stats().renewals > 2)
  }
  console.log(
    JSON.stringify({ route, limited, size, inputs, commits, verified: true, ...wire.stats() })
  )
} finally {
  wire.close()
  await rm(root, { recursive: true, force: true })
}
