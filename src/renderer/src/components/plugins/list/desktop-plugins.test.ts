import { desktopPluginEntry } from './desktop-plugin-entry'
import simplified from '../presentation/descriptions/zh.json'
import traditional from '../presentation/descriptions/zh-Hant.json'
import { expect, it } from 'vitest'
import { remotePluginEntry } from '../../../../../shared/apimes/desktop-plugin-source'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import {
  readComputerPlugins,
  requireSafeList,
  missingPlugins,
  catalogDecision,
  installPinned,
  localInstall
} from './desktop-plugins'
const device = { id: 'd', name: 'Desk', route: 'relay' }
const entry: PluginHostListEntry = {
  pluginKey: 'team.notes',
  name: 'Notes',
  version: '1.0.0',
  publisher: 'team',
  isDev: false,
  consentFingerprint: null,
  status: 'idle',
  needsReconsent: false,
  official: false,
  bundled: false,
  capabilities: [],
  panels: [],
  commands: [],
  hasWorker: false,
  restarts: 0
}
const url = 'https://example.com/team/notes'
const source = {
  kind: 'git' as const,
  url,
  reference: url,
  resolvedCommit: 'a'.repeat(40),
  contentHash: 'b'.repeat(64)
}
it.each([
  'https://token@example.com/a',
  'https://a:b@example.com/a',
  'https://example.com/a?k=secret',
  'ssh://example.com/a#secret',
  'file:///tmp/a',
  'git@example.com:a/b'
])('removes private sources before transport and rejects forged rows for %s', async (unsafe) => {
  const row = { ...entry, source: { ...source, url: unsafe, reference: unsafe } }
  expect(remotePluginEntry(row)).toEqual({ ...entry, unavailableSource: 'unsafe' })
  const list = await readComputerPlugins(device, async () => [row])
  expect(localInstall(list.plugins[0]!, [], [])).toBeUndefined()
})
it('omits development and local paths and rejects a private catalog URL', () => {
  expect(remotePluginEntry({ ...entry, isDev: true, source })).toEqual({
    ...entry,
    isDev: true,
    unavailableSource: 'local'
  })
  expect(
    remotePluginEntry({
      ...entry,
      source: { ...source, kind: 'local-path', reference: '/private', path: '/private' }
    })
  ).toEqual({ ...entry, unavailableSource: 'local' })
  expect(
    remotePluginEntry({
      ...entry,
      source: {
        ...source,
        kind: 'marketplace',
        marketplace: { reference: `${url}?secret`, resolvedCommit: source.resolvedCommit }
      }
    })
  ).toEqual({ ...entry, unavailableSource: 'unsafe' })
})
it('checks compatibility before requesting a list, isolates offline hosts and read failures', async () => {
  const offline = await readComputerPlugins({ ...device, route: undefined }, async () => {
    throw new Error('unreachable')
  })
  expect(offline.issue).toBe('offline')
  expect((await readComputerPlugins(device, async () => requireSafeList([]))).issue).toBe('update')
  expect(
    (
      await readComputerPlugins(device, async () => {
        requireSafeList(['plugins.safe-list.v1'])
        return null
      })
    ).issue
  ).toBe('failed')
})
it('matches by installed key across sources and pins the source selected on each computer', async () => {
  const { plugins } = await readComputerPlugins(device, async () => [
    { ...entry, source },
    { ...entry, source: { ...source, url: `${url}-fork` } },
    { ...entry, pluginKey: '../bad' }
  ])
  expect(plugins).toHaveLength(2)
  expect(missingPlugins(plugins, [])).toHaveLength(1)
  expect(missingPlugins(plugins, [entry])).toEqual([])
  const pin = localInstall(plugins[1]!, [], [])
  if (pin?.kind !== 'git') {
    throw new Error('missing git pin')
  }
  expect(pin).toMatchObject({
    url: `${url}-fork`,
    expectedPluginKey: 'team.notes',
    expectedCommit: 'a'.repeat(40),
    expectedContentHash: 'b'.repeat(64)
  })
  const yes = async () => true
  await expect(
    installPinned(pin, yes, async () => ({ ok: false, error: 'Repository not found' }))
  ).rejects.toThrow('unavailable')
  await expect(
    installPinned(
      pin,
      async () => false,
      async () => {
        throw new Error('unexpected install')
      }
    )
  ).resolves.toBeUndefined()
  await expect(
    installPinned(pin, yes, async () => ({ ok: false, error: 'desktop_plugin_mismatch' }))
  ).rejects.toThrow('mismatch')
  await expect(
    installPinned(pin, yes, async () => ({ ok: false, error: 'fetch failed' }))
  ).rejects.toThrow('failed')
  await expect(
    installPinned(pin, yes, async () => ({
      ok: true,
      ...entry,
      ...source,
      consentFingerprint: 'verified'
    }))
  ).resolves.toMatchObject({ pluginKey: 'team.notes' })
})

it('only offers a matching release from the current, unblocked catalog snapshot', () => {
  const catalog = { kind: 'git' as const, url: 'https://example.com/team/catalog', ref: 'main' }
  const p = {
    ...entry,
    source: {
      ...source,
      kind: 'marketplace' as const,
      marketplace: { reference: catalog.url, ref: 'main' }
    }
  }
  const current = {
    id: 'catalog',
    source: catalog,
    marketplace: { name: 'Team', owner: 'team', resolvedCommit: 'c'.repeat(40), fetchedAt: 1 },
    stale: false,
    official: false,
    addedAt: 0
  }
  const listing = {
    marketplaceSourceId: 'catalog',
    marketplaceName: 'Team',
    marketplaceOwner: 'team',
    marketplaceCommit: 'c'.repeat(40),
    pluginKey: 'team.notes',
    source: { kind: 'git' as const, url, ref: 'main' },
    categories: [],
    official: false,
    bundled: false
  }
  expect(localInstall(p, [listing], [])?.kind).toBe('missingCatalog')
  expect(localInstall(p, [], [current])?.kind).toBe('missingPlugin')
  expect(localInstall(p, [listing], [{ ...current, refreshing: true, stale: true }])?.kind).toBe(
    'refreshing'
  )
  expect(localInstall(p, [listing], [{ ...current, stale: true }])?.kind).toBe('stale')
  expect(localInstall(p, [listing], [{ ...current, error: 'timeout' }])?.kind).toBe('stale')
  expect(
    localInstall(p, [{ ...listing, marketplaceCommit: 'd'.repeat(40) }], [current])?.kind
  ).not.toBe('marketplace')
  expect(
    localInstall(p, [{ ...listing, blockedByKillList: { reason: 'unsafe' } }], [current])?.kind
  ).toBe('blocked')
  expect(localInstall(p, [listing], [current])?.kind).toBe('marketplace')
})

it('requires another decision when the local catalog changed and binds it to the reviewed version and bytes', () => {
  const p = { ...entry, source }
  expect(catalogDecision(p, source.contentHash, '1.0.0')).toBe('install')
  expect(catalogDecision(p, 'different', '1.0.0')).toBe('mismatch')
  expect(catalogDecision(p, 'new', '2.0.0')).toBe('confirm')
  const reviewed = { hash: 'new', version: '2.0.0' }
  expect(catalogDecision(p, 'new', '2.0.0', reviewed)).toBe('install')
  expect(catalogDecision(p, 'changed', '2.0.0', reviewed)).toBe('confirm')
})

it('localizes remote plugin descriptions while preserving untranslated manifests', () => {
  const remote = {
    pluginKey: 'agimaulana.mobile-devices',
    name: 'Mobile Devices',
    version: '1.0.0',
    description: 'Manage Android devices',
    isDev: false
  }
  expect(desktopPluginEntry(remote, simplified).description).toBe(
    '管理 Android 设备和模拟器，内嵌屏幕镜像。'
  )
  expect(desktopPluginEntry(remote, traditional).description).toBe(
    '管理 Android 裝置和模擬器，內嵌螢幕映象。'
  )
  expect(desktopPluginEntry(remote, {}).description).toBe('Manage Android devices')
  expect(desktopPluginEntry(remote, undefined).description).toBe('Manage Android devices')
})
