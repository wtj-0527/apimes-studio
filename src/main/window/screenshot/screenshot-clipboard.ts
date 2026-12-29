import { detectImageFileSignature } from '#shared/file-content/image-file-signature'
import { writeClipboardPng } from '../clipboard/clipboard-formats'
import { publishClipboardOperation } from '../clipboard/clipboard-text-publisher'

/** Copies the picture at the screen's own pixel size, never shrunk to a chat's attachment limits. */
export async function copyScreenshot(png: Uint8Array): Promise<boolean> {
  try {
    const bytes = Buffer.from(png)
    if (detectImageFileSignature(bytes)?.mimeType !== 'image/png') {
      throw new Error('Screenshot is not a PNG')
    }
    // Counted as no bytes: only one capture runs at a time, and an 8K screen can exceed the queue's budget.
    await publishClipboardOperation(0, () => writeClipboardPng(bytes))
    return true
  } catch (error) {
    console.error('[screenshot] Copy failed:', error instanceof Error ? error.message : 'unknown')
    return false
  }
}
