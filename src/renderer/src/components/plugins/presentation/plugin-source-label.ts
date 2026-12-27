import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { pluginCatalogDisplayName } from '@/store/plugins/installation/apimes-plugin-catalog-name'
import type { PluginListEntry } from '../list/plugin-list-entries'

export function sourceLabel(entry: PluginListEntry, t: Translate = translate): string | null {
  const source = entry.installed?.source
  if (entry.installed?.bundled || source?.kind === 'bundled') {
    return t('auto.components.settings.PluginDetailPage.bundled', 'Bundled with Orca')
  }
  if (source?.kind === 'local-path') {
    return t('auto.components.settings.PluginDetailPage.localFolder', 'Local folder')
  }
  if (source?.kind === 'git') {
    return t('auto.components.settings.PluginDetailPage.gitUrl', 'Git URL')
  }
  // Why: the verified-source chip already names a community catalog.
  const listing = entry.listing
  return entry.verifiedSource.kind === 'catalog' || !listing
    ? null
    : pluginCatalogDisplayName(listing.marketplaceName, listing.marketplaceUrl, t)
}
