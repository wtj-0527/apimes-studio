import { appKey } from '../../storage/app-storage-names'
import { deriveHostCacheKey } from '../generations/host-cache-key'

/** The app's own pages live in two trees, so a new one is written while the other may be on screen. */
export type AppPageSlot = 'a' | 'b'

export const APP_PAGE_SLOT_KEY: Readonly<Record<AppPageSlot, string>> = {
  a: deriveHostCacheKey(appKey('app-page:a')),
  b: deriveHostCacheKey(appKey('app-page:b'))
}

export const APP_PAGE_SLOT_KEYS: readonly string[] = Object.values(APP_PAGE_SLOT_KEY)
