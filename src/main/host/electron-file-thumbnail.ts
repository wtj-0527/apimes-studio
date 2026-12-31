import { nativeImage, type NativeImage } from 'electron'
import { mediaFileKind } from '#shared/file-preview/media-mime-types'
import type { FileThumbnail } from '../runtime/construction/runtime-desktop-surface'

const JPEG_QUALITIES = [75, 55, 35]

/** An encoded image's own size: a system thumbnail reports the size asked for instead. */
function pngSize(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

async function thumbnailOf(path: string, edge: number): Promise<NativeImage | null> {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const image = await nativeImage
      .createThumbnailFromPath(path, { width: edge, height: edge })
      .catch(() => null)
    if (image && !image.isEmpty()) {
      return image
    }
  }
  if (mediaFileKind(path)) {
    return null
  }
  const image = nativeImage.createFromPath(path)
  return image.isEmpty() ? null : image
}

/** A picture of the file at most `maxEdge` long and `maxBytes` big; null when the system has none. */
export async function electronFileThumbnail(
  path: string,
  maxEdge: number,
  maxBytes: number
): Promise<FileThumbnail | null> {
  const image = await thumbnailOf(path, maxEdge)
  const png = image?.toPNG()
  if (!png?.length) {
    return null
  }
  const whole = nativeImage.createFromBuffer(png)
  const { width, height } = pngSize(png)
  // BGRA: a system without a decoder answers with the format's icon, whose corners are clear.
  const clear = whole.toBitmap()[3] === 0
  if (clear && mediaFileKind(path)) {
    return null
  }
  for (let edge = maxEdge; edge >= 32; edge = Math.floor(edge / 2)) {
    const scale = Math.min(1, edge / Math.max(width, height))
    const size = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale))
    }
    const fitted = scale < 1 ? whole.resize({ ...size, quality: 'best' }) : whole
    if (hasClearPixels(fitted)) {
      const bytes = fitted.toPNG()
      if (bytes.length <= maxBytes) {
        return { bytes, mimeType: 'image/png', ...size }
      }
      continue
    }
    for (const quality of JPEG_QUALITIES) {
      const bytes = fitted.toJPEG(quality)
      if (bytes.length <= maxBytes) {
        return { bytes, mimeType: 'image/jpeg', ...size }
      }
    }
  }
  return null
}

function hasClearPixels(image: NativeImage): boolean {
  const pixels = image.toBitmap()
  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha]! < 255) {
      return true
    }
  }
  return false
}
