import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { GitCommandTimeoutError } from '../../../shared/git/commands/git-command-timeout'
import { encodeRgbaPng } from '../../browser/extensions/actions/browser-extension-action-icon'
import * as repository from '../installation/plugin-git-repository'
import { PluginImageCache, sha256Hex } from '../media/plugin-image-cache'
import { CATALOG_FETCH_ROUND_MAX_OBJECTS } from './plugin-catalog-fetch-round'
import { catalogReads } from './plugin-catalog-read-state'
import { PluginMarketplaceStore } from './plugin-marketplace-store'
import { PluginMarketplaceService } from './plugin-marketplace-service'

function coverRef(path: string, sha256: string) {
  return { path, alt: path, sha256, width: 800, height: 500 }
}

function screenshotRef(path: string, sha256: string) {
  return { path, alt: path, sha256, width: 1280, height: 800 }
}

function listedPlugin(
  id: string,
  images: {
    cover?: ReturnType<typeof coverRef>
    screenshots?: ReturnType<typeof screenshotRef>[]
  }
) {
  return {
    id,
    source: { kind: 'git', url: `https://git.example.com/acme/${id}.git`, ref: 'main' },
    releases: [
      {
        version: '1.0.0',
        commit: 'a'.repeat(40),
        contentHash: 'b'.repeat(64),
        execution: 'data',
        minimumOrca: '1.0.0',
        images
      }
    ]
  }
}

async function addCatalogWithTimeout(input: {
  url: string
  plugins: ReturnType<typeof listedPlugin>[]
  files: Record<string, Buffer | string>
  timeoutPath: string
  refresh?: boolean
}) {
  const rootDir = await mkdtemp(join(tmpdir(), 'orca-catalog-timeout-'))
  const repoDir = join(rootDir, 'repo')
  const pluginsDataDir = join(rootDir, 'data')
  const imageCache = new PluginImageCache(join(pluginsDataDir, 'image-cache'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8' }).trim()
  const catalog = { catalogVersion: 2, name: 'Acme', owner: 'acme', plugins: input.plugins }
  try {
    await mkdir(repoDir, { recursive: true })
    await writeFile(join(repoDir, 'orca-catalog.json'), JSON.stringify(catalog))
    await Promise.all(
      Object.entries(input.files).map(([path, content]) => writeFile(join(repoDir, path), content))
    )
    git('-c', 'init.defaultObjectFormat=sha1', 'init', '--quiet')
    git('add', '.')
    git('-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '-m', 'catalog')
    const commit = git('rev-parse', 'HEAD')
    const timeoutBlob = git('rev-parse', `HEAD:${input.timeoutPath}`)
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    let reads = 0
    vi.spyOn(repository, 'readPluginGitCommit').mockImplementation(async (_input, read) => {
      reads++
      return {
        commit,
        value: await read(repoDir, commit, {
          async fetchObjects(objects) {
            if (objects.includes(timeoutBlob)) {
              if (input.refresh) {
                started.resolve()
                await resume.promise
              }
              throw new GitCommandTimeoutError(120_000)
            }
            return 0
          },
          fetchBlobsUpTo: vi.fn()
        })
      }
    })
    const store = new PluginMarketplaceStore(pluginsDataDir)
    const service = new PluginMarketplaceService({ pluginsDataDir, imageCache, store })
    const source = { kind: 'git' as const, url: input.url, ref: 'main' }
    if (input.refresh) {
      const { id } = await store.addSource(source)
      const first = service.refreshSource(id)
      const second = service.refreshSource(id)
      try {
        await started.promise
        await Promise.all([first, second])
        expect(reads).toBe(1)
        expect(await service.findPlugin(id, 'acme.mixed')).toMatchObject({
          marketplaceCommit: commit,
          pluginKey: 'acme.mixed',
          release: { version: '1.0.0' }
        })
        expect((await service.findPlugin(id, 'acme.mixed'))?.images).toBeUndefined()
      } finally {
        resume.resolve()
      }
      await vi.waitFor(async () => {
        expect((await service.listSources())[0]?.loadingImages).toBeFalsy()
      })
      expect((await service.listSources())[0]?.stale).toBe(false)
    } else {
      await service.addSource(source)
    }
    const listed = await new PluginMarketplaceService({ pluginsDataDir, imageCache }).listPlugins()
    return {
      imagesOf: (id: string) => listed.find((plugin) => plugin.pluginKey === id)?.release?.images,
      hasCached: (sha256: string) => imageCache.has(sha256),
      cleanup: async () => {
        vi.restoreAllMocks()
        catalogReads.delete(input.url)
        await rm(rootDir, { recursive: true, force: true })
      }
    }
  } catch (error) {
    vi.restoreAllMocks()
    catalogReads.delete(input.url)
    await rm(rootDir, { recursive: true, force: true })
    throw error
  }
}

it('saves the catalog when a later image fetch times out, keeping verified and unread covers and dropping rejected ones', async () => {
  const coverBytes = encodeRgbaPng(800, 500, [])
  const verified = coverRef('verified.png', sha256Hex(coverBytes))
  // Rejected covers fill the first fetch round, so the round holding the unread cover times out.
  const rejected = Array.from({ length: CATALOG_FETCH_ROUND_MAX_OBJECTS - 1 }, (_, i) =>
    coverRef(`rejected-${i}.png`, i.toString(16).padStart(64, 'e'))
  )
  const unread = coverRef('unread.png', 'f'.repeat(64))
  const run = await addCatalogWithTimeout({
    url: 'https://git.example.com/acme/catalog.git',
    plugins: [
      listedPlugin('acme.cover', { cover: verified }),
      ...rejected.map((cover, i) => listedPlugin(`acme.r${String(i).padStart(2, '0')}`, { cover })),
      listedPlugin('acme.unread', { cover: unread })
    ],
    files: {
      [verified.path]: coverBytes,
      [unread.path]: 'unread',
      ...Object.fromEntries(rejected.map((cover) => [cover.path, cover.path]))
    },
    timeoutPath: unread.path
  })
  try {
    expect(run.imagesOf('acme.cover')).toEqual({ cover: verified })
    expect(await run.hasCached(verified.sha256)).toBe(true)
    expect(run.imagesOf('acme.r00')).toBeUndefined()
    expect(run.imagesOf('acme.unread')).toEqual({ cover: unread })
  } finally {
    await run.cleanup()
  }
})

it('publishes once before previews settle and drops absent images when a batch times out', async () => {
  const missingShot = screenshotRef('missing-shot.png', '1'.repeat(64))
  const unreadShot = screenshotRef('unread-shot.png', '3'.repeat(64))
  const run = await addCatalogWithTimeout({
    refresh: true,
    url: 'https://git.example.com/acme/catalog-missing.git',
    plugins: [listedPlugin('acme.mixed', { screenshots: [missingShot, unreadShot] })],
    // Only unread-shot.png exists in the commit; missing-shot.png is absent.
    files: { [unreadShot.path]: 'unread' },
    timeoutPath: unreadShot.path
  })
  try {
    expect(run.imagesOf('acme.mixed')).toEqual({ screenshots: [unreadShot] })
  } finally {
    await run.cleanup()
  }
})
