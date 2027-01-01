import { cn } from '@/lib/class-names'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import type { UpdateDownload } from '#shared/updater/update-status-types'

/** An update's download; a host too old to say how many bytes arrived leaves only the percent. */
export function UpdateDownloadLine({
  download,
  percent,
  className
}: {
  download: UpdateDownload | undefined
  percent: number | null
  className?: string
}): React.JSX.Element | null {
  const style = cn('text-xs text-muted-foreground', className)
  if (download?.transferred != null) {
    return (
      <TransferLine bytes={download.transferred} total={download.total ?? 0} className={style} />
    )
  }
  return percent === null ? null : (
    <span className={cn('block tabular-nums', style)}>{`${Math.round(percent)}%`}</span>
  )
}
