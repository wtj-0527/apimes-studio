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
  const { BOT_PACKAGE_MANIFEST_PATH } = await import('../../shared/bots/sharing/bot-package')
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
  it('open a bot link whose package is in APIMes’s own storage, and no other host', async () => {
    asFork()
    const archivePath = join(root, 'shared-bot.tar.gz')
    const written = await botPackage(archivePath)
    const bytes = new Uint8Array(await readFile(archivePath))
    const { BotShareClient } = await import('../bots/sharing/bot-share-client')
    const { fetchSharedBot } = await import('../bots/sharing/bot-share-receive')
    const { skillPackageDownloadOrigins } =
      await import('../skills/runtime-transfer/skill-package-download-origins')
    const version = {
      packageId: 'p1',
      versionId: 'v1',
      name: 'bot-crafted',
      description: '',
      packageDigest: written.transport.botDigest,
      archiveSha256: written.archiveSha256,
      compressedBytes: written.compressedBytes,
      createdAt: '2026-12-27T05:00:28.388138Z',
      manifest: { displayName: 'Crafted' },
      publisher: { displayName: null },
      publishedAt: '2026-12-27T05:00:28.388138Z'
    }
    const open = (url: string) => {
      const fetcher = async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
        const asked = String(input)
        if (asked === url) {
          return new Response(bytes, {
            headers: { 'content-type': 'application/vnd.apimes-studio.skill+tar+gzip' }
          })
        }
        return asked.endsWith('/download-grants')
          ? Response.json({ grant: { url, expiresAt: '2099-01-01T00:00:00Z' }, version })
          : Response.json({ share: { id: 's1', version } })
      }
      const client = new BotShareClient({
        fetcher,
        auth: async () => {
          throw new Error('not signed in')
        }
      })
      return fetchSharedBot(
        client,
        {
          temporaryRoot: join(root, 'downloads'),
          allowedOrigins: skillPackageDownloadOrigins(false),
          requireHttps: true,
          fetcher
        },
        's1'
      )
    }
    const storage = 'apimes-studio-share.42575acb5ba52cb3995fd7b09a9d3332.r2.cloudflarestorage.com'
    const opened = await open(`https://${storage}/skills/uploads/u1?X-Amz-Signature=x`)
    expect(opened && 'read' in opened ? opened.read.bot.name : null).toBe('Crafted')
    for (const elsewhere of [
      'https://apimes-studio-share.another-account.r2.cloudflarestorage.com/u1',
      `https://${storage.replace('apimes-studio-share', 'another-bucket')}/u1`,
      `https://${storage}.evil.example/u1`,
      `https://${storage}:8443/u1`,
      `http://${storage}/u1`,
      'https://storage.googleapis.com/bucket/u1'
    ]) {
      await expect(open(elsewhere)).rejects.toThrow(/^skill-download-(?:origin|url)-rejected$/)
    }
  })

  it('install a shared skill or bundle from APIMes’s own storage', async () => {
    asFork()
    const { setMainHttpClient } = await import('../network/http-client')
    const { RuntimeSkillInstallCommands } =
      await import('../runtime/integrations/skill/runtime-skill-install-commands')
    const asked: string[] = []
    setMainHttpClient({
      fetch: async (asking) => {
        asked.push(asking)
        return new Response(null, { status: 404 })
      },
      proxySession: () => null
    })
    const host = {
      getRuntimeId: () => 'runtime-1',
      getUserDataPath: () => root,
      isPackaged: () => true,
      listRepos: () => [],
      listFolderWorkspaces: () => []
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the download stops at 404, before any other host method is read.
    const commands = new RuntimeSkillInstallCommands(host as never)
    const url =
      'https://apimes-studio-share.42575acb5ba52cb3995fd7b09a9d3332.r2.cloudflarestorage.com/skills/uploads/u1'
    const identity = {
      packageId: 'p1',
      versionId: 'v1',
      archiveSha256: 'a'.repeat(64),
      compressedBytes: 10
    }
    const ingress = { kind: 'download-grant' as const, url, expiresAt: '2099-01-01T00:00:00Z' }
    const destination = { scope: 'global' as const }
    try {
      await expect(
        commands.installSharedSkillRequest({
          operationId: 'one',
          package: { ...identity, packageDigest: 'b'.repeat(64) },
          ingress,
          destination,
          conflictResolution: 'cancel'
        })
      ).rejects.toThrow('skill-download-transport-failed')
      await expect(
        commands.installSharedSkillBundleRequest({
          operationId: 'two',
          package: { ...identity, bundleDigest: 'b'.repeat(64) },
          selectedSkillIds: ['s1'],
          ingress,
          destination,
          conflictDecisions: []
        })
      ).rejects.toThrow('skill-download-transport-failed')
    } finally {
      setMainHttpClient(null)
    }
    // Storage is reached, then answers 404: nothing is installed here.
    expect(asked).toEqual([url, url])
  })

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
