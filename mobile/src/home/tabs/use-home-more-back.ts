import { useCallback, useState } from 'react'
import { HOME_BAR_SLOTS, type HomeDestinationId } from './home-tab-order'
import type { HomeTabId } from './home-tabs'

/** Back from a page opened from More: to the tab it was opened over. Null on a page with a slot in the bar. */
export function useHomeMoreBack(
  tab: HomeTabId,
  order: readonly HomeDestinationId[],
  selectTab: (tab: HomeTabId) => void
): (() => void) | null {
  const inBar = (id: HomeTabId) => id === 'feed' || order.slice(0, HOME_BAR_SLOTS).includes(id)
  const shownInBar = inBar(tab)
  const [openedOver, setOpenedOver] = useState<HomeTabId>('feed')
  if (shownInBar && openedOver !== tab) {
    setOpenedOver(tab)
  }
  // The tab it was opened over can have been moved into More since.
  const target = inBar(openedOver) ? openedOver : 'feed'
  const back = useCallback(() => selectTab(target), [selectTab, target])
  return shownInBar ? null : back
}
