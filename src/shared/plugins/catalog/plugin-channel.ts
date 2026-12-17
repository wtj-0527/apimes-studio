import {
  isOfficialMarketplaceGitSource,
  isSameGitRepository,
  OFFICIAL_MARKETPLACE_GIT_SOURCE,
  type PluginMarketplaceGitSource
} from './plugin-marketplace'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from './plugin-install-link'
type CatalogSource = Pick<PluginMarketplaceGitSource, 'url' | 'ref'>

export function isOfficialPluginChannel(source: CatalogSource): boolean {
  return (
    source.ref === OFFICIAL_MARKETPLACE_GIT_SOURCE.ref && isOfficialMarketplaceGitSource(source.url)
  )
}

export function isCommunityPluginChannel(source: CatalogSource): boolean {
  return (
    source.ref === COMMUNITY_MARKETPLACE_GIT_SOURCE.ref &&
    isSameGitRepository(source.url, COMMUNITY_MARKETPLACE_GIT_SOURCE.url)
  )
}

export function pluginChannelLabel(source: CatalogSource): string | null {
  if (isOfficialPluginChannel(source)) {
    return 'Upstream (stablyai)'
  }
  if (isCommunityPluginChannel(source)) {
    return 'Community (stablyai)'
  }
  return null
}
