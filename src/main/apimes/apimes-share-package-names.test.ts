// APIMes fork layer (docs/apimes/FORK.md): skill bundles and bot packages APIMes Studio shares carry its
// own sharing folder, and packages shared before the rename (Orca's `dev.orca.*-sharing`) still open.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'

let root: string

beforeEach(async () => {
  setApimesUpstreamTestMode(true)
  vi.resetModules()
  root = await mkdtemp(join(tmpdir(), 'apimes-share-names-'))
})
afterEach(async () => {
  setApimesUpstreamTestMode(true)
  await rm(root, { recursive: true, force: true })
})

/** Loads the next imports as the fork build. */
function asFork(): void {
  setApimesUpstreamTestMode(false)
  vi.resetModules()
}

async function archiveText(path: string): Promise<string> {
  return gunzipSync(await readFile(path)).toString('latin1')
}

async function skillSource(): Promise<string> {
  const directory = join(root, 'source', 'alpha-skill')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'SKILL.md'), '---\nname: alpha-skill\ndescription: Alpha\n---\n')
  return directory
}

async function bundle(archivePath: string, sourceDirectory: string) {
  const { createSkillBundleArchive } =
    await import('../skills/bundle-archive/skill-bundle-creation')
  return createSkillBundleArchive({
    sources: [{ sourceDirectory }],
    archivePath,
    packageId: 'package_1',
    versionId: 'version_1',
    bundleName: 'team-skills'
  })
}

async function botContent(): Promise<string> {
  const { BOT_PACKAGE_MANIFEST_PATH } = await import('../../shared/bots/bot-package')
  const directory = join(root, `bot-${Math.random().toString(36).slice(2)}`)
  const manifest = join(directory, ...BOT_PACKAGE_MANIFEST_PATH.split('/'))
  await mkdir(join(manifest, '..'), { recursive: true })
  const bot = { schemaVersion: 1, name: 'Crafted', purpose: '', agentHint: 'claude' }
  const empty = { skills: [], tools: [], connectors: [], schedules: [], eventSuggestions: [] }
  await writeFile(manifest, JSON.stringify({ ...bot, ...empty, memory: [] }))
  await writeFile(join(directory, 'SOUL.md'), '# Crafted\n')
  return directory
}

async function botPackage(archivePath: string) {
  const { writeBotPackageArchive } = await import('../bots/sharing/bot-package-archive')
  return writeBotPackageArchive({
    contentDirectory: await botContent(),
    archivePath,
    packageId: 'p1',
    versionId: 'v1',
    name: 'bot-crafted',
    displayName: 'Crafted',
    description: ''
  })
}

describe('skill bundles', () => {
  it('are written and read under APIMes Studio’s sharing folder only', async () => {
    const legacy = await bundle(join(root, 'legacy.tar.gz'), await skillSource())
    expect(await archiveText(legacy.archivePath)).toContain('dev.orca.skill-sharing/manifest.json')
    asFork()
    const { extractSkillBundleArchive } =
      await import('../skills/bundle-archive/skill-bundle-extraction')
    await expect(
      extractSkillBundleArchive({
        archivePath: legacy.archivePath,
        destinationDirectory: join(root, 'legacy-out'),
        expectedBundleDigest: legacy.manifest.bundleDigest
      })
    ).rejects.toThrow()

    const created = await bundle(join(root, 'new.tar.gz'), join(root, 'source', 'alpha-skill'))
    const text = await archiveText(created.archivePath)
    expect(text).toContain('com.apimes.studio.skill-sharing/manifest.json')
    expect(text).not.toContain('dev.orca.')
    await expect(
      extractSkillBundleArchive({
        archivePath: created.archivePath,
        destinationDirectory: join(root, 'new-out'),
        expectedBundleDigest: created.manifest.bundleDigest
      })
    ).resolves.toBeTruthy()
  })
})

describe('bot packages', () => {
  it('are written and read under APIMes Studio’s sharing folder only', async () => {
    const legacyPath = join(root, 'legacy-bot.tar.gz')
    await botPackage(legacyPath)
    expect(await archiveText(legacyPath)).toContain('dev.orca.bot-sharing/bot.json')
    asFork()
    const { readBotPackageArchive } = await import('../bots/sharing/bot-package-archive')
    await expect(
      readBotPackageArchive({ archivePath: legacyPath, destinationDirectory: join(root, 'b1') })
    ).rejects.toThrow()

    const newPath = join(root, 'new-bot.tar.gz')
    const written = await botPackage(newPath)
    const text = await archiveText(newPath)
    expect(text).toContain('com.apimes.studio.bot-sharing/manifest.json')
    expect(text).toContain('com.apimes.studio.bot-sharing/bot.json')
    expect(text).not.toContain('dev.orca.')
    expect(written).toBeTruthy()
  })
})

describe('share requests', () => {
  it('send APIMes Studio’s header names and accept only its download type', async () => {
    asFork()
    const { orcaFileName } = await import('../../shared/branding/apimes-machine-names')
    expect(['x-orca-edit-token', 'x-orca-client'].map(orcaFileName)).toEqual([
      'x-apimes-studio-edit-token',
      'x-apimes-studio-client'
    ])
    const { isSkillPackageContentType } =
      await import('../../shared/skills/packages/skill-package-manifest')
    expect(isSkillPackageContentType('application/vnd.apimes-studio.skill+tar+gzip')).toBe(true)
    expect(isSkillPackageContentType('application/vnd.orca.skill+tar+gzip')).toBe(false)
  })
})
