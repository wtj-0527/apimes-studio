import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { apimesBuildHash, sha256OfFile } from './apimes-build-hash'

let dir: string | null = null
afterEach(async () => {
  if (dir) {
    await rm(dir, { recursive: true, force: true })
    dir = null
  }
})

it('hashes the packaged app.asar once per launch', async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-build-hash-'))
  await writeFile(join(dir, 'app.asar'), 'abc')
  const sha256OfAbc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  expect(await sha256OfFile(join(dir, 'app.asar'))).toBe(sha256OfAbc)
  expect(await apimesBuildHash(dir)).toBe(sha256OfAbc)
  // Cached: a later change in the folder (or another folder) does not re-read it.
  await writeFile(join(dir, 'app.asar'), 'changed')
  expect(await apimesBuildHash(dir)).toBe(sha256OfAbc)
})

it('answers null when the archive is missing', async () => {
  expect(await sha256OfFile(join(tmpdir(), 'apimes-missing-dir-xyz', 'app.asar'))).toBeNull()
})
