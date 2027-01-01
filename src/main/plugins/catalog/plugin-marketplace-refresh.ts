import type { PluginMarketplaceFetchResult } from './plugin-marketplace-fetch'
import { catalogFailure } from './plugin-catalog-failure'
import type {
  PluginMarketplaceCachedSnapshot,
  PluginMarketplaceRegisteredSource,
  PluginMarketplaceStore
} from './plugin-marketplace-store'
import type { PluginImageCache } from '../media/plugin-image-cache'
import {
  cacheValidatedMarketplace,
  saveMarketplaceSnapshot,
  pruneMarketplaceImageCache
} from './plugin-marketplace-provenance'

export type MarketplaceFetcher = (
  source: PluginMarketplaceRegisteredSource,
  cachedSnapshot?: PluginMarketplaceCachedSnapshot | null,
  onIndex?: (index: PluginMarketplaceFetchResult) => void
) => Promise<PluginMarketplaceFetchResult>

export class MarketplaceRefresh {
  private readonly fetcher: MarketplaceFetcher
  private readonly imageLoads = new Map<string, Promise<unknown>>()

  constructor(
    private readonly store: PluginMarketplaceStore,
    private readonly imageCache: PluginImageCache | null,
    fetcher?: MarketplaceFetcher
  ) {
    this.fetcher =
      fetcher ??
      (async (source, cachedSnapshot, onIndex) =>
        (await import('./plugin-marketplace-fetch')).fetchPluginMarketplace(source, {
          cachedSnapshot: cachedSnapshot ?? null,
          onIndex,
          imageCache: this.imageCache
        }))
  }

  loadingImages(id: string): boolean {
    return this.imageLoads.has(id)
  }

  async run(
    source: PluginMarketplaceRegisteredSource,
    cached: PluginMarketplaceCachedSnapshot | null
  ): Promise<PluginMarketplaceCachedSnapshot> {
    try {
      return await this.load(source, cached)
    } catch (error) {
      throw catalogFailure(source.source.url, error)
    }
  }

  private async load(
    source: PluginMarketplaceRegisteredSource,
    cached: PluginMarketplaceCachedSnapshot | null
  ): Promise<PluginMarketplaceCachedSnapshot> {
    const first = Promise.withResolvers<PluginMarketplaceFetchResult>()
    let indexed = false
    const complete = this.fetcher(source, cached, (index) => {
      indexed = true
      first.resolve(index)
    })
    void complete.then(first.resolve, first.reject)
    const fetched = await cacheValidatedMarketplace(source, await first.promise, this.imageCache)
    if (indexed) {
      fetched.imagesPending = true
    }
    // Keep cached previews available for reuse until extraction has verified their replacements.
    const snapshot = indexed
      ? await this.store.writeSnapshot({ source, ...fetched })
      : await saveMarketplaceSnapshot(this.store, source, fetched, this.imageCache)
    if (indexed) {
      this.finishImages(source, snapshot, complete)
    }
    return snapshot
  }

  private finishImages(
    source: PluginMarketplaceRegisteredSource,
    snapshot: PluginMarketplaceCachedSnapshot,
    complete: Promise<PluginMarketplaceFetchResult>
  ): void {
    const task = complete
      .then(async (result) => {
        if (result.marketplaceCommit !== snapshot.marketplaceCommit) {
          return
        }
        const validated = await cacheValidatedMarketplace(source, result, this.imageCache)
        await this.store.writeSnapshot({
          source,
          ...validated,
          expected: snapshot,
          fetchedAt: snapshot.fetchedAt
        })
        void pruneMarketplaceImageCache(this.store, this.imageCache).catch(() => undefined)
      })
      .catch((error: unknown) => {
        catalogFailure(source.source.url, error, 'images')
      })
      .finally(() => {
        if (this.imageLoads.get(source.id) === task) {
          this.imageLoads.delete(source.id)
        }
      })
    this.imageLoads.set(source.id, task)
  }

  async fetchAndValidate(
    source: PluginMarketplaceRegisteredSource,
    cachedSnapshot?: PluginMarketplaceCachedSnapshot | null
  ): Promise<PluginMarketplaceFetchResult> {
    try {
      const fetched = await this.fetcher(source, cachedSnapshot)
      return await cacheValidatedMarketplace(source, fetched, this.imageCache)
    } catch (error) {
      throw catalogFailure(source.source.url, error)
    }
  }
}
