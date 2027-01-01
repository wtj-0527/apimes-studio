import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { createTransferReadingHook } from '#shared/transfer-progress/transfer-reading-hook'
import { transferParts } from '#shared/transfer-progress/transfer-words'

const useTransferReading = createTransferReadingHook({ useEffect, useState })

/** "17.0 / 140.0 MB · 12% · 2.3 MB/s · 53 s left" on one line. Where that doesn't fit, the size goes
 *  first, then the percent. Keep it mounted only while the transfer runs. */
export function TransferLine({
  bytes,
  total,
  className
}: {
  bytes: number
  /** 0 when unknown. */
  total: number
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const { detail, done, amount } = transferParts(
    { bytes, total },
    useTransferReading(bytes, total),
    t
  )
  return (
    <span data-transfer-line="" className={cn('relative block min-w-0 tabular-nums', className)}>
      {/* Speed and time change every second, too often to be read out. */}
      <span className="sr-only">{done}</span>
      {/* Reversed, so what doesn't fit wraps out of sight from the front. */}
      <span
        aria-hidden="true"
        className="flex h-[1lh] flex-row-reverse flex-wrap justify-end overflow-hidden whitespace-pre"
      >
        {detail ? <span className="max-w-full truncate">{detail}</span> : null}
        <span>{detail ? `${done} · ` : done}</span>
        {amount ? <span>{`${amount} · `}</span> : null}
      </span>
    </span>
  )
}
