import { isGitAccessFailure } from '../../../../../shared/git/remotes/git-access-failure'
import { z } from 'zod'
import { shareableRepository } from '../../../../../shared/apimes/desktop-plugin-source'
import { isQualifiedPluginKey } from '../../../../../shared/plugins/frames/plugin-tab-key'
import {
  PLUGIN_COMMIT_PATTERN,
  PLUGIN_CONTENT_HASH_PATTERN
} from '../../../../../shared/plugins/installation/plugin-install-lockfile'
import { isPluginRepositoryPath } from '../../../../../shared/plugins/installation/plugin-path-safety'
import { safePluginDisplayText } from '../../../../../shared/plugins/manifest/plugin-display-text'
import { gitUrlPluginPublisher } from '../../../../../shared/plugins/installation/plugin-publisher-derivation'
import type {
  PluginHostInstallSource,
  PluginHostInstallResult,
  PluginMarketplaceHostListing,
  PluginMarketplaceHostSourceState
} from '../../../../../preload/api/plugins/plugin-host-api'

const url = z.string().refine(shareableRepository)
const source = z.object({
  kind: z.enum(['git', 'marketplace']),
  url,
  path: z.string().max(512).refine(isPluginRepositoryPath).optional(),
  resolvedCommit: z.string().regex(PLUGIN_COMMIT_PATTERN),
  contentHash: z.string().regex(PLUGIN_CONTENT_HASH_PATTERN),
  marketplace: z.object({ reference: url, ref: z.string().max(256).optional() }).optional()
})
const plugin = z.object({
  pluginKey: z.string().max(129).refine(isQualifiedPluginKey),
  name: safePluginDisplayText(z.string().min(1).max(160)),
  version: z.string().regex(/^[\w.+-]{1,128}$/),
  description: safePluginDisplayText(z.string().max(512)).optional().catch(undefined),
  isDev: z.boolean(),
  unavailableSource: z.enum(['local', 'unsafe']).optional(),
  source: source.optional().catch(undefined)
})
export type DesktopPlugin = z.infer<typeof plugin>
export type ComputerPlugins = {
  name: string
  id: string
  plugins: DesktopPlugin[]
  issue?: 'update' | 'offline' | 'failed'
}
export function missingPlugins(rows: DesktopPlugin[], installed: readonly { pluginKey: string }[]) {
  const seen = new Set(installed.map((p) => p.pluginKey))
  return rows.filter((p) => {
    if (seen.has(p.pluginKey)) {
      return false
    }
    seen.add(p.pluginKey)
    return true
  })
}

export function requireSafeList(capabilities?: readonly string[]) {
  if (!capabilities?.includes('plugins.safe-list.v1')) {
    throw new Error('update')
  }
}
export async function readComputerPlugins(
  device: { name: string; id: string; route?: string },
  read: () => Promise<unknown>
): Promise<ComputerPlugins> {
  const { name, id } = device
  if (!device.route) {
    return { name, id, plugins: [], issue: 'offline' }
  }
  try {
    const data = await read()
    if (!Array.isArray(data)) {
      throw new Error('failed')
    }
    const plugins = data.flatMap((row) => {
      const parsed = plugin.safeParse(row)
      return parsed.success ? [parsed.data] : []
    })
    return { name, id, plugins }
  } catch (e) {
    return {
      name,
      id,
      plugins: [],
      issue: e instanceof Error && e.message === 'update' ? 'update' : 'failed'
    }
  }
}

export function localInstall(
  p: DesktopPlugin,
  listings: readonly PluginMarketplaceHostListing[],
  sources: readonly PluginMarketplaceHostSourceState[]
) {
  const s = p.source
  if (!s || p.isDev || p.unavailableSource) {
    return
  }
  if (s.kind === 'git') {
    if (s.path || s.marketplace || gitUrlPluginPublisher(s.url) !== p.pluginKey.split('.')[0]) {
      return
    }
    return {
      kind: 'git' as const,
      url: s.url,
      ref: s.resolvedCommit,
      expectedCommit: s.resolvedCommit,
      expectedPluginKey: p.pluginKey,
      expectedContentHash: s.contentHash
    }
  }
  const catalog = s.marketplace
  if (!catalog) {
    return
  }
  const source = sources.find(
    (c) => c.source.url === catalog.reference && c.source.ref === catalog.ref
  )
  if (!source) {
    return { kind: 'missingCatalog' as const }
  }
  if (source.refreshing) {
    return { kind: 'refreshing' as const }
  }
  if (source.error || source.stale || !source.marketplace) {
    return { kind: 'stale' as const, sourceId: source.id }
  }
  const listing = listings.find(
    (l) =>
      l.marketplaceSourceId === source.id &&
      l.marketplaceCommit === source.marketplace?.resolvedCommit &&
      l.pluginKey === p.pluginKey &&
      l.source.url === s.url &&
      l.source.path === s.path
  )
  if (listing && !listing.blockedByKillList) {
    return { kind: 'marketplace' as const, listing }
  }
  return listing?.blockedByKillList
    ? { kind: 'blocked' as const, block: listing.blockedByKillList }
    : { kind: 'missingPlugin' as const }
}

export function catalogDecision(
  p: DesktopPlugin,
  hash: string,
  version: string,
  confirmed?: { hash: string; version: string }
) {
  if (hash === p.source?.contentHash && version === p.version) {
    return 'install'
  }
  if (version === p.version) {
    return 'mismatch'
  }
  return confirmed?.hash === hash && confirmed.version === version ? 'install' : 'confirm'
}

export async function installPinned(
  source: Extract<PluginHostInstallSource, { kind: 'git' }>,
  confirm: () => Promise<boolean>,
  install: (source: PluginHostInstallSource) => Promise<PluginHostInstallResult>
) {
  if (!(await confirm())) {
    return
  }
  const result = await install(source)
  if (!result.ok) {
    if (result.error === 'desktop_plugin_unavailable' || isGitAccessFailure(result.error)) {
      throw new Error('unavailable')
    }
    throw new Error(result.error === 'desktop_plugin_mismatch' ? 'mismatch' : 'failed')
  }
  return result
}
