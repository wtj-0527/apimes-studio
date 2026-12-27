// APIMes fork layer (docs/apimes/FORK.md): Orca's two default catalogs name themselves "Orca Official
// Plugins" and "Orca Community Plugins". They are upstream's, not APIMes's, so the fork shows what
// they are instead of their names. Matched by the URL the catalog is read from, never its claim.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { isOfficialMarketplaceGitSource } from '../../../../../shared/plugins/catalog/plugin-marketplace'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from '../../../../../shared/plugins/catalog/plugin-install-link'
import { isSameGitRepository } from '../../../../../shared/plugins/catalog/plugin-git-repository-identity'

type UpstreamCatalog = 'official' | 'community'

function upstreamCatalog(url: string | null | undefined): UpstreamCatalog | null {
  if (!url || !isApimesForkActive()) {
    return null
  }
  if (isOfficialMarketplaceGitSource(url)) {
    return 'official'
  }
  return isSameGitRepository(url, COMMUNITY_MARKETPLACE_GIT_SOURCE.url) ? 'community' : null
}

/** True for upstream's default catalogs in the fork, where the publisher is named alone. */
export function isUpstreamDefaultCatalog(url: string | null | undefined): boolean {
  return upstreamCatalog(url) !== null
}

/** The catalog's name as the fork shows it; other catalogs keep their own name. */
export function pluginCatalogDisplayName(
  name: string,
  url: string | null | undefined,
  t: Translate = translate
): string {
  switch (upstreamCatalog(url)) {
    case 'official':
      return t('apimes.plugins.upstreamCatalog', 'Upstream official catalog')
    case 'community':
      return t('apimes.plugins.communityCatalog', 'Community catalog')
    case null:
      return name
  }
}

/** A registered catalog's shown name: its display name once read, else its URL. */
export function pluginCatalogSourceDisplayName(
  source: { source: { url: string }; marketplace: { name: string } | null },
  t: Translate = translate
): string {
  return source.marketplace
    ? pluginCatalogDisplayName(source.marketplace.name, source.source.url, t)
    : source.source.url
}
