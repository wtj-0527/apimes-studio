// APIMes fork layer (docs/apimes/FORK.md): where the APIMes usage sits in the status bar. Like upstream's
// usage area it takes the free width, so the segments after it stay at the right edge. Providers
// the APIMes plans don't cover (a DeepSeek API balance, say) follow with upstream's chips.
import React, { useMemo } from 'react'
import { useAppStoreFields } from '@/store/use-app-store-keys'

import { selectAppRailWidth } from '@/components/app-rail/app-rail-layout'
import { ApimesStatusBarUsage } from './ApimesStatusBarUsage'
import { StatusBarUsageArea } from '../StatusBarUsageArea'
import type { StatusBarController } from '../composition/use-status-bar-controller'
import { usageBesideApimes } from './apimes-beside-provider-usage'

/** The status bar's own left padding (px-3.5) and the usage chip's (px-1.5). */
const STATUS_BAR_PADDING_PX = 14
const CHIP_PADDING_PX = 6
/** Gap between the rail column and the first plan icon, like the sidebar's content inset. */
const SIDEBAR_INSET_PX = 10
/** Without a rail the first icon still keeps clear of the window's rounded corner. */
const NO_RAIL_INSET_PX = 8

/**
 * Left padding that puts the first plan icon in the sidebar's column, right of the app rail, so
 * the bottom-left corner under the rail (account button) stays clear (王总 12-09).
 */
export function apimesUsageAreaInset(railWidth: number): number {
  if (railWidth <= 0) {
    return NO_RAIL_INSET_PX
  }
  return Math.max(
    NO_RAIL_INSET_PX,
    railWidth + SIDEBAR_INSET_PX - STATUS_BAR_PADDING_PX - CHIP_PADDING_PX
  )
}

export function ApimesStatusBarUsageArea({
  controller
}: {
  controller: StatusBarController
}): React.JSX.Element {
  const railWidth = useAppStoreFields(
    ['settings', 'appRailPreview', 'appRailIntroStage'],
    selectAppRailWidth
  )
  const beside = useMemo(() => usageBesideApimes(controller), [controller])
  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-3"
      style={{ paddingLeft: apimesUsageAreaInset(railWidth) }}
      data-testid="apimes-status-bar-usage-area"
    >
      <ApimesStatusBarUsage />
      {beside ? <StatusBarUsageArea view={beside} menu={controller} /> : null}
    </div>
  )
}
