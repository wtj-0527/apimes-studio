import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('../../network/http-client', () => ({ getMainHttpClient: () => ({ fetch: fetchMock }) }))
vi.mock('../../node-runtime/runtime-download-size', () => ({
  runtimeDownloadBytes: vi.fn(async () => 1234)
}))

import {
  APIMES_NPM_MIRROR_REGISTRY,
  NPM_OFFICIAL_REGISTRY,
  apimesMirrorFirst,
  apimesNpmRegistries,
  npmNativeBuildPin,
  setApimesNpmRuntimeMirror,
  unpackApimesNpmPackage,
  type NpmNativeBuild
} from './apimes-npm-runtime-mirror'

const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString('base64')}`
const codex: NpmNativeBuild = {
  label: 'Codex',
  pkg: '@openai/codex',
  build: (version) => ({ pkg: '@openai/codex', version: `${version}-linux-x64` }),
  executables: ['bin/codex']
}

function answer(routes: Record<string, unknown>): void {
  fetchMock.mockImplementation(async (url: string) => {
    const body = routes[url]
    return body === undefined
      ? new Response('missing', { status: 404 })
      : new Response(JSON.stringify(body), { status: 200 })
  })
}

const mirrorRoutes = (tarball: string) => ({
  [`${APIMES_NPM_MIRROR_REGISTRY}/@openai%2fcodex/latest`]: { version: '0.177.4' },
  [`${APIMES_NPM_MIRROR_REGISTRY}/@openai%2fcodex/0.177.4-linux-x64`]: {
    version: '0.177.4-linux-x64',
    dist: { tarball, integrity: INTEGRITY }
  }
})

describe('apimes npm runtime mirror', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    setApimesNpmRuntimeMirror(true)
  })

  it('pins the platform build from the mirror', async () => {
    const tarball = `${APIMES_NPM_MIRROR_REGISTRY}/@openai/codex/-/codex-0.177.4-linux-x64.tgz`
    answer(mirrorRoutes(tarball))
    const pin = await npmNativeBuildPin(APIMES_NPM_MIRROR_REGISTRY, codex)
    expect(pin).toEqual({
      version: '0.177.4',
      url: tarball,
      archiveSha512: Buffer.alloc(64, 7).toString('hex'),
      archiveBytes: 1234,
      format: 'tar.gz',
      executables: ['bin/codex']
    })
  })

  it('refuses a tarball from another host than the registry that vouched for it', async () => {
    answer(mirrorRoutes('https://elsewhere.example/codex.tgz'))
    await expect(npmNativeBuildPin(APIMES_NPM_MIRROR_REGISTRY, codex)).rejects.toThrow(
      'no matching build'
    )
  })

  it('falls back to the official lookup when the mirror fails, and skips it when turned off', async () => {
    answer({})
    const official = vi.fn(async () => null)
    await expect(apimesMirrorFirst(codex, official)()).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalled()
    expect(official).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    setApimesNpmRuntimeMirror(false)
    await apimesMirrorFirst(codex, official)()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(apimesNpmRegistries()).toEqual([NPM_OFFICIAL_REGISTRY])
  })

  describe('unpack', () => {
    let folder: string
    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), 'apimes-npm-unpack-'))
    })
    afterEach(async () => {
      await rm(folder, { recursive: true, force: true })
    })

    it("moves a nested build's files to the top and drops package/", async () => {
      const inner = join(folder, 'package', 'vendor', 'x86_64-unknown-linux-musl')
      await mkdir(join(inner, 'bin'), { recursive: true })
      await writeFile(join(inner, 'bin', 'codex'), '')
      await writeFile(join(folder, 'package', 'package.json'), '{}')
      await unpackApimesNpmPackage(folder, join('vendor', 'x86_64-unknown-linux-musl'))
      expect((await readdir(folder)).sort()).toEqual(['bin'])
      expect(await readdir(join(folder, 'bin'))).toEqual(['codex'])
    })

    it('leaves an official release alone', async () => {
      await writeFile(join(folder, 'copilot'), '')
      await unpackApimesNpmPackage(folder)
      expect(await readdir(folder)).toEqual(['copilot'])
    })
  })
})
