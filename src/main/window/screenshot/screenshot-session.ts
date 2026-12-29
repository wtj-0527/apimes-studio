import { nativeImage } from 'electron'
import {
  CLIPBOARD_IMAGE_MAX_PIXELS,
  CLIPBOARD_IMAGE_MAX_SOURCE_BYTES
} from '#shared/clipboard/clipboard-image'
import { detectImageFileSignature } from '#shared/file-content/image-file-signature'
import type { ScreenshotResult } from '#shared/screenshot/screenshot-contract'
import { encodeClipboardNativeImagePng } from '../clipboard/clipboard-image-png-encode'
import {
  freezeDisplays,
  requestScreenRecordingListing,
  screenshotBlockedReason
} from './screenshot-frames'
import { pickFromFrozenDisplays } from './screenshot-overlay-windows'

// Long enough for the button's own tooltip to fade, so it isn't in the picture.
export const SCREENSHOT_BUTTON_SETTLE_MS = 150

let running = false

/** The pasted-image limits, met by shrinking rather than refusing a whole 6K screen. */
async function fitAttachmentLimits(png: Uint8Array): Promise<Uint8Array> {
  const bytes = Buffer.from(png)
  if (detectImageFileSignature(bytes)?.mimeType !== 'image/png') {
    throw new Error('Screenshot is not a PNG')
  }
  const image = nativeImage.createFromBuffer(bytes)
  const { width, height } = image.getSize()
  if (image.isEmpty()) {
    throw new Error('Screenshot could not be decoded')
  }
  return bytes.byteLength <= CLIPBOARD_IMAGE_MAX_SOURCE_BYTES &&
    width * height <= CLIPBOARD_IMAGE_MAX_PIXELS
    ? png
    : encodeClipboardNativeImagePng(image)
}

/** One capture at a time for the whole app: a second press while one is open does nothing. */
export async function takeScreenshot({
  signal,
  settleMs = 0
}: {
  signal: AbortSignal
  settleMs?: number
}): Promise<ScreenshotResult> {
  if (running) {
    return { status: 'busy' }
  }
  running = true
  try {
    const blocked = screenshotBlockedReason()
    if (blocked) {
      if (blocked === 'permission-needed') {
        requestScreenRecordingListing()
      }
      return { status: blocked }
    }
    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs))
    }
    const frozen = await freezeDisplays()
    if (frozen.length === 0) {
      return { status: 'failed' }
    }
    const finished = await pickFromFrozenDisplays(frozen, signal)
    return finished
      ? {
          status: 'captured',
          png: await fitAttachmentLimits(finished.png),
          copied: finished.copied
        }
      : { status: 'cancelled' }
  } catch (error) {
    console.error(
      '[screenshot] Capture failed:',
      error instanceof Error ? error.message : 'unknown'
    )
    return { status: 'failed' }
  } finally {
    running = false
  }
}
