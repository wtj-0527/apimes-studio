import {
  createDownloadReadout,
  formatDownloadAmount,
  formatDownloadSpeed
} from '../attachment-text/download-progress'
import { formatResetDuration } from '../agent-usage/rate-limits/rate-limit-reset-format'
import type { UpdateDownload } from './update-status-types'

export function createUpdateMeter(now = Date.now) {
  let read = createDownloadReadout(now)
  let last: UpdateDownload = {}
  let started = 0
  return (sample: UpdateDownload): UpdateDownload => {
    const { transferred, total, bytesPerSecond } = sample
    if (transferred == null || !Number.isFinite(transferred)) {
      return sample
    }
    // A resumed file starts at its saved offset. A differential fallback changes the total.
    if (last.transferred == null || transferred < last.transferred || last.total !== total) {
      read = createDownloadReadout(now)
      started = now()
      last = {}
    }
    const reading = read(transferred, total ?? 0)
    const speed =
      now() - started < 1000
        ? (last.bytesPerSecond ?? bytesPerSecond)
        : (reading?.speed ?? last.bytesPerSecond)
    last = { transferred, total, bytesPerSecond: speed }
    return last
  }
}

export function remainingMinutes({
  total,
  transferred,
  bytesPerSecond
}: UpdateDownload): number | null {
  if (
    !total ||
    transferred == null ||
    !bytesPerSecond ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0 ||
    total <= transferred
  ) {
    return null
  }
  const minutes = (total - transferred) / bytesPerSecond / 60
  return Number.isFinite(minutes) && minutes < 1440 ? Math.floor(minutes) : null
}

export function downloadText(
  { transferred, total, bytesPerSecond }: UpdateDownload,
  minutes: number | null,
  locale: string,
  t: (key: string, fallback: string, params?: Record<string, string>) => string
) {
  const size = total && total > 0 ? total : transferred
  const amount = size && size > 0 ? formatDownloadAmount(transferred ?? 0, size) : null
  const count =
    amount && transferred != null && total && total > 0
      ? `${amount.bytes} / ${amount.total}`
      : amount?.total
  if (total && transferred != null && transferred >= total) {
    return { count, detail: '' }
  }
  const speed =
    bytesPerSecond != null && Number.isFinite(bytesPerSecond) && bytesPerSecond >= 0
      ? bytesPerSecond === 0
        ? '0 KB/s'
        : `${formatDownloadSpeed(bytesPerSecond)}/s`
      : null
  const eta =
    !speed || !bytesPerSecond || minutes === null
      ? null
      : minutes === 0
        ? t('studioUpdate.underMinute', 'Less than 1 min left')
        : t('studioUpdate.remaining', 'About {{time}} left', {
            time: formatResetDuration(minutes * 60000, (value, unit) =>
              new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' })
                .format(value)
                .replace(/(\d)(?=[分小時时天])/u, '$1 ')
            )
          })
  return { count, detail: [speed, eta].filter(Boolean).join(' · ') }
}
