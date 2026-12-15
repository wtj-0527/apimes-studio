import { attachmentDownloadChunkSchema } from './attachment-download-chunk'
import type { AttachmentTextRequest } from './attachment-text-source'

export function measureProgress(
  current: { bytes: number; total: number },
  previous: { bytes: number; time: number },
  time: number
) {
  const elapsed = time - previous.time
  return {
    ...current,
    percent: current.total ? Math.floor((current.bytes * 100) / current.total) : 0,
    speed:
      elapsed > 0 ? Math.max(0, Math.round(((current.bytes - previous.bytes) * 1000) / elapsed)) : 0
  }
}

const SPEED_WINDOW_MS = 1500

/** Progress whose speed covers the last moments only, so a stall reads as a stall, not a slow average. */
export function createDownloadMeter(now: () => number) {
  const samples: { bytes: number; time: number }[] = []
  return (bytes: number, total: number) => {
    const time = now()
    samples.push({ bytes, time })
    while (samples.length > 2 && time - samples[0]!.time > SPEED_WINDOW_MS) {
      samples.shift()
    }
    return measureProgress({ bytes, total }, samples[0]!, time)
  }
}

/** How often a card repaints its progress; the last reading always paints. */
export const DOWNLOAD_PAINT_INTERVAL_MS = 250
/** How long a shown speed holds: a figure that changes several times a second can't be read. */
const SPEED_HOLD_MS = 1000

/** The meter's readings, fit to paint: none sooner than the paint interval after the last (null
 *  then), except the final one, and a speed that changes at most once a second. */
export function createDownloadReadout(now: () => number) {
  const meter = createDownloadMeter(now)
  let painted = -Infinity
  let speed = { value: 0, at: -Infinity }
  return (bytes: number, total: number): ReturnType<typeof measureProgress> | null => {
    const reading = meter(bytes, total)
    const time = now()
    if (time - painted < DOWNLOAD_PAINT_INTERVAL_MS && !(total > 0 && bytes >= total)) {
      return null
    }
    painted = time
    if (time - speed.at >= SPEED_HOLD_MS) {
      speed = { value: reading.speed, at: time }
    }
    return { ...reading, speed: speed.value }
  }
}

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
export function formatDownloadAmount(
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

/** A speed at one decimal and never in bare bytes: "0.4 KB", "3.2 MB". */
export function formatDownloadSpeed(bytesPerSecond: number): string {
  const unit = Math.max(1, byteUnit(Math.max(bytesPerSecond, 0)))
  return `${(Math.max(bytesPerSecond, 0) / 1024 ** unit).toFixed(1)} ${BYTE_UNITS[unit]}`
}

/** A stored attachment's size from a one-byte read, so its card can say how big it is before saving. */
export async function probeAttachmentSize(
  read: (request: AttachmentTextRequest) => Promise<unknown>,
  path: string
): Promise<number> {
  return attachmentDownloadChunkSchema.parse(
    await read({ path, offset: 0, length: 1, download: true })
  ).size
}
