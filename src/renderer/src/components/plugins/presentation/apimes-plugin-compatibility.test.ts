import { expect, it } from 'vitest'
import {
  isApimesForkActive,
  setApimesUpstreamTestMode
} from '../../../../../shared/branding/apimes-fork-mode'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from '../../../../../shared/plugins/catalog/plugin-install-link'
import { pluginListEntryFromListing } from '../list/plugin-list-entries'
import { isCompatibleCatalogPlugin } from './apimes-plugin-compatibility'

it('checks the catalog URL even when a third party claims the same publisher and catalog name', () => {
  const upstream = !isApimesForkActive()
  setApimesUpstreamTestMode(false)
  try {
    const compatible = (marketplaceUrl: string): boolean =>
      isCompatibleCatalogPlugin(
        pluginListEntryFromListing({
          pluginKey: 'example.demo',
          marketplaceSourceId: 'community',
          marketplaceName: 'Community',
          marketplaceOwner: 'stablyai',
          marketplaceCommit: 'c',
          marketplaceUrl,
          source: { kind: 'git', url: 'https://github.com/example/plugin.git', ref: 'main' },
          categories: [],
          official: false,
          bundled: false,
          release: {
            version: '1.0.0',
            commit: 'd'.repeat(40),
            contentHash: 'e'.repeat(64),
            execution: 'data',
            minimumOrca: '1.4.245',
            types: []
          }
        }),
        '1.4.319'
      )
    expect(compatible(COMMUNITY_MARKETPLACE_GIT_SOURCE.url)).toBe(true)
    expect(compatible('https://github.com/example/orca-community-plugins.git')).toBe(false)
  } finally {
    setApimesUpstreamTestMode(upstream)
  }
})
