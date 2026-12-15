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

/** A stored attachment's size from a one-byte read, so its card can say how big it is before saving. */
export async function probeAttachmentSize(
  read: (request: AttachmentTextRequest) => Promise<unknown>,
  path: string
): Promise<number> {
  return attachmentDownloadChunkSchema.parse(
    await read({ path, offset: 0, length: 1, download: true })
  ).size
}
