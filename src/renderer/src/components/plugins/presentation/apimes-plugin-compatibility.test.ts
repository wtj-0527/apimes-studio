import { expect, it } from 'vitest'
import {
  isApimesForkActive,
  setApimesUpstreamTestMode
} from '../../../../../shared/branding/apimes-fork-mode'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from '../../../../../shared/plugins/catalog/plugin-install-link'
import { pluginListEntryFromListing } from '../list/plugin-list-entries'
import { isCompatibleCatalogPlugin } from './apimes-plugin-compatibility'

it('distinguishes runtime incompatibility from installability by exact publisher and plugin ID', () => {
  const upstream = !isApimesForkActive()
  setApimesUpstreamTestMode(false)
  try {
    const compatible = (pluginKey: string): boolean =>
      isCompatibleCatalogPlugin(
        pluginListEntryFromListing({
          pluginKey,
          marketplaceSourceId: 'community',
          marketplaceName: 'Community',
          marketplaceOwner: 'stablyai',
          marketplaceCommit: 'c',
          marketplaceUrl: COMMUNITY_MARKETPLACE_GIT_SOURCE.url,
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
    expect(compatible('ellebam.context-meter')).toBe(false)
    expect(compatible('joneszeng.orchestra')).toBe(false)
    expect(compatible('rolottr.auto-collapse')).toBe(false)
    expect(compatible('other.context-meter')).toBe(true)
    expect(compatible('mswdev.fleet-monitor')).toBe(true)
  } finally {
    setApimesUpstreamTestMode(upstream)
  }
})
