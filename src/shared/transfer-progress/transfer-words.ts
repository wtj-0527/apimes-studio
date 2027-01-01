import type { TransferReading } from './transfer-meter'

type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

function byteUnit(bytes: number): number {
  let unit = 0
  while (unit < BYTE_UNITS.length - 1 && bytes >= 1024 ** (unit + 1)) {
    unit += 1
  }
  return unit
}

/** "12.3" of "36.0 MB": the count in the total's unit and precision, so the line keeps its width
 *  as the count grows instead of changing units and decimals on the way. */
export function formatTransferAmount(
  bytes: number,
  total: number
): { bytes: string; total: string } {
  const unit = byteUnit(total)
  const digits = unit === 0 ? 0 : 1
  const format = (value: number) => (value / 1024 ** unit).toFixed(digits)
  return {
    bytes: format(Math.min(Math.max(bytes, 0), total)),
    total: `${format(total)} ${BYTE_UNITS[unit]}`
  }
}

/** At one decimal and never in bare bytes: "0.4 KB", "3.2 MB". */
function speedSize(bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) {
    return '0 KB'
  }
  const unit = Math.max(1, byteUnit(bytesPerSecond))
  return `${(bytesPerSecond / 1024 ** unit).toFixed(1)} ${BYTE_UNITS[unit]}`
}

export function formatTransferTime(seconds: number, t: Translate): string {
  if (seconds < 60) {
    return t('transfer.seconds', '{{s}} s', { s: seconds })
  }
  const minutes = Math.floor(seconds / 60)
  return minutes < 60
    ? t('transfer.minutes', '{{m}} min {{s}} s', { m: minutes, s: seconds % 60 })
    : t('transfer.hours', '{{h}} h {{m}} min', { h: Math.floor(minutes / 60), m: minutes % 60 })
}

export type TransferParts = {
  /** Always shown: speed, then time left, or time taken when the size is unknown. */
  detail: string
  /** Dropped second: the percent, or how much arrived when the size is unknown. */
  done: string
  /** Dropped first: "17.0 / 140.0 MB". */
  amount: string
}

/** One line about a running transfer, in the parts a narrow place drops in turn. */
export function transferParts(
  { bytes, total }: { bytes: number; total: number },
  { speed, etaSeconds, elapsedSeconds }: TransferReading,
  t: Translate
): TransferParts {
  const sized = total > 0
  const amount = formatTransferAmount(bytes, sized ? total : bytes)
  const time = !sized
    ? speed !== null &&
      t('transfer.elapsed', '{{time}} elapsed', { time: formatTransferTime(elapsedSeconds, t) })
    : etaSeconds !== null &&
      t('transfer.left', '{{time}} left', { time: formatTransferTime(etaSeconds, t) })
  const finished = sized && bytes >= total
  return {
    detail:
      finished || speed === null
        ? ''
        : [t('transfer.speed', '{{size}}/s', { size: speedSize(speed) }), time]
            .filter(Boolean)
            .join(' · '),
    done: sized ? `${transferPercent(bytes, total)}%` : amount.total,
    // Too early to measure shows the percent alone.
    amount: sized && speed !== null && !finished ? `${amount.bytes} / ${amount.total}` : ''
  }
}

export function transferPercent(bytes: number, total: number): number {
  return total > 0 ? Math.min(100, Math.max(0, Math.floor((bytes * 100) / total))) : 0
}
