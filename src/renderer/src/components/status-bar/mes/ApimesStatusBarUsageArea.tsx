// Mes fork layer (docs/mes/FORK.md): where the APIMes usage sits in the status bar. Like upstream's
// usage area it takes the free width, so the segments after it stay at the right edge.
import React from 'react'
import { useAppStore } from '@/store/index'
import { selectAppRailWidth } from '@/components/app-rail/app-rail-layout'
import { ApimesStatusBarUsage } from './ApimesStatusBarUsage'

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

export function ApimesStatusBarUsageArea(): React.JSX.Element {
  const railWidth = useAppStore(selectAppRailWidth)
  return (
    <div
      className="flex min-w-0 flex-1 items-center"
      style={{ paddingLeft: apimesUsageAreaInset(railWidth) }}
      data-testid="apimes-status-bar-usage-area"
    >
      <ApimesStatusBarUsage />
    </div>
  )
}
