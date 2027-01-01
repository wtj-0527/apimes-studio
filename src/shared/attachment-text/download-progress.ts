import { attachmentDownloadChunkSchema } from './attachment-download-chunk'
import type { AttachmentTextRequest } from './attachment-text-source'

/** How often a card repaints its progress. */
export const DOWNLOAD_PAINT_INTERVAL_MS = 250

/** A stored attachment's size from a one-byte read, so its card can say how big it is before saving. */
export async function probeAttachmentSize(
  read: (request: AttachmentTextRequest) => Promise<unknown>,
  path: string
): Promise<number> {
  return attachmentDownloadChunkSchema.parse(
    await read({ path, offset: 0, length: 1, download: true })
  ).size
}
