import type { OrcaCloudCapabilities } from '../../../shared/orca-profiles/orca-cloud-capabilities'
import {
  APIMES_STUDIO_CLOUD_TEAM_POLICY_FLAGS as flags,
  type RequiredPluginRule
} from '../../../shared/orca-profiles/orca-cloud-team-policy'
import {
  isOfficialMarketplaceGitSource,
  type PluginMarketplaceGitSource
} from '../../../shared/plugins/catalog/plugin-marketplace'
import {
  isOfficialPluginChannel,
  isCommunityPluginChannel
} from '../../../shared/plugins/catalog/plugin-channel'
export { isOfficialPluginChannel, isCommunityPluginChannel }
import {
  marketplaceSourceId,
  type PluginMarketplaceRegisteredSource,
  type PluginMarketplaceStore
} from './plugin-marketplace-store'

type CatalogSource = Pick<PluginMarketplaceGitSource, 'url' | 'ref'>

function sameCatalog(left: CatalogSource, right: CatalogSource): boolean {
  return left.url === right.url && left.ref === right.ref
}

function findInternalCatalog(
  source: CatalogSource,
  capabilities: OrcaCloudCapabilities | undefined
) {
  return capabilities?.teamPolicy?.internalCatalogs?.find((catalog) => sameCatalog(catalog, source))
}

export function getCatalogManagingTeams(
  source: CatalogSource,
  capabilities: OrcaCloudCapabilities | undefined
): string[] | undefined {
  if (!findInternalCatalog(source, capabilities)) {
    return undefined
  }
  return (
    capabilities?.teamPolicy?.internalCatalogAttribution?.find(({ catalog }) =>
      sameCatalog(catalog, source)
    )?.teamNames ?? []
  )
}

export function allowsTeamCatalogSource(
  source: CatalogSource,
  capabilities: OrcaCloudCapabilities | undefined
): boolean {
  if (capabilities?.flags[flags.plugins] === false) {
    return false
  }
  if (findInternalCatalog(source, capabilities)) {
    return true
  }
  if (isOfficialPluginChannel(source)) {
    return capabilities?.flags[flags.officialPlugins] !== false
  }
  if (isCommunityPluginChannel(source)) {
    return capabilities?.flags[flags.communityPlugins] !== false
  }
  return capabilities?.flags[flags.allowMemberSources] !== false
}

export class PluginMarketplaceTeamPolicy {
  constructor(private readonly getCapabilities?: () => OrcaCloudCapabilities | undefined) {}

  allows(source: PluginMarketplaceGitSource, capabilities = this.getCapabilities?.()): boolean {
    return allowsTeamCatalogSource(source, capabilities)
  }

  requiredPluginRules(): readonly RequiredPluginRule[] | undefined {
    return this.getCapabilities?.()?.teamPolicy?.requiredPluginRules
  }

  isDefaultOfficialSource(source: CatalogSource): boolean {
    return this.getCapabilities?.()
      ? isOfficialPluginChannel(source)
      : isOfficialMarketplaceGitSource(source.url)
  }

  managedByTeams(source: CatalogSource): string[] | undefined {
    return getCatalogManagingTeams(source, this.getCapabilities?.())
  }

  isManaged(sourceId: string, capabilities = this.getCapabilities?.()): boolean {
    return (
      capabilities?.teamPolicy?.internalCatalogs?.some(
        (source) => marketplaceSourceId(source) === sourceId
      ) ?? false
    )
  }

  async list(store: PluginMarketplaceStore): Promise<PluginMarketplaceRegisteredSource[]> {
    const capabilities = this.getCapabilities?.()
    const sources = await store.listSources()
    if (!capabilities) {
      return [...sources]
    }
    const visible = sources.filter(({ source }) => this.allows(source, capabilities))
    const visibleIds = new Set(visible.map(({ id }) => id))
    for (const source of capabilities.teamPolicy?.internalCatalogs ?? []) {
      const id = marketplaceSourceId(source)
      if (!visibleIds.has(id) && this.allows(source, capabilities)) {
        visibleIds.add(id)
        visible.push({ id, source, addedAt: capabilities.refreshedAt })
      }
    }
    return visible
  }
}
