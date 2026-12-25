import { localizeDescriptions } from '../presentation/apimes-plugin-descriptions'
import type { DesktopPlugin } from './desktop-plugins'
import type { PluginListEntry } from './plugin-list-entries'
export function desktopPluginEntry(
  p: DesktopPlugin,
  descriptions: Parameters<typeof localizeDescriptions>[1],
  listing?: PluginListEntry
): PluginListEntry {
  return localizeDescriptions([listing ?? unlisted(p)], descriptions)[0]!
}
function unlisted(p: DesktopPlugin): PluginListEntry {
  return {
    pluginKey: p.pluginKey,
    name: p.name,
    publisher: p.pluginKey.split('.')[0]!,
    version: p.version,
    description: p.description ?? null,
    official: false,
    categories: [],
    types: [],
    minimumOrca: null,
    updateVersion: null,
    catalogIds: [],
    updatable: false,
    autoUpdate: { updatedTo: null, needsReview: false },
    installed: null,
    listing: null,
    verifiedSource: { kind: 'unverified' },
    alsoListedBy: []
  }
}
