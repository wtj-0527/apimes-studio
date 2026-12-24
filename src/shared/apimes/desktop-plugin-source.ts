import type { PluginHostListEntry } from '../plugins/plugin-list-entry'

export function shareableRepository(url: unknown): url is string {
  if (
    typeof url !== 'string' ||
    url.length > 2048 ||
    !/^(https|ssh):\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/[\w./-]+$/.test(url)
  ) {
    return false
  }
  try {
    const parsed = new URL(url)
    return (
      !!parsed.hostname &&
      !parsed.hostname.startsWith('-') &&
      !parsed.hostname.includes('..') &&
      url.split('/').every((part) => part !== '.' && part !== '..')
    )
  } catch {
    return false
  }
}

export function remotePluginEntry(entry: PluginHostListEntry): PluginHostListEntry {
  const { source, ...rest } = entry
  if (rest.repository && !shareableRepository(rest.repository)) {
    delete rest.repository
  }
  if (rest.homepage && !shareableRepository(rest.homepage)) {
    delete rest.homepage
  }
  if (entry.isDev || source?.kind === 'local-path') {
    delete rest.error
    return { ...rest, unavailableSource: 'local' }
  }
  if (!source || source.kind === 'bundled') {
    return rest
  }
  if (
    !shareableRepository(source.url) ||
    (source.marketplace && !shareableRepository(source.marketplace.reference))
  ) {
    delete rest.error
    return { ...rest, unavailableSource: 'unsafe' }
  }
  return {
    ...rest,
    source: {
      kind: source.kind,
      reference: source.url,
      url: source.url,
      path: source.path,
      marketplace: source.marketplace,
      resolvedCommit: source.resolvedCommit,
      contentHash: source.contentHash
    }
  }
}
