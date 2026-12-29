import {
  normalizeRect,
  type ArrowShape,
  type MarkupPoint,
  type NormalizedRect,
  type PenShape,
  type RectShape,
  type TextShape
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import { drawShape } from '@/components/browser-pane/annotate/drawing/markup-shape-render'
import type { ScreenshotOverlayFrame } from '#shared/screenshot/screenshot-contract'
import type { ScreenshotSize } from './screenshot-geometry'
import { pixelate } from './screenshot-mosaic'

export type MosaicShape = { id: string; kind: 'mosaic'; from: MarkupPoint; to: MarkupPoint }
export type ScreenshotShape = RectShape | ArrowShape | PenShape | TextShape | MosaicShape

const MOSAIC_BLOCK = 12

export function drawFrozenFrame(canvas: HTMLCanvasElement, frame: ScreenshotOverlayFrame): void {
  const { width, height } = frame
  canvas.width = width
  canvas.height = height
  const pixels = new Uint32Array(width * height)
  new Uint8Array(pixels.buffer).set(frame.bgra.subarray(0, pixels.byteLength))
  for (let i = 0; i < pixels.length; i += 1) {
    const value = pixels[i]
    // BGRA to RGBA, opaque.
    pixels[i] = 0xff000000 | (value & 0x0000ff00) | ((value & 0xff) << 16) | ((value >>> 16) & 0xff)
  }
  canvas
    .getContext('2d')
    ?.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0)
}

export type ScreenshotView = {
  /** The part of the picture being shown or exported, in picture pixels. */
  crop: NormalizedRect
  screen: ScreenshotSize
  picture: ScreenshotSize
}

function paintMosaic(
  ctx: CanvasRenderingContext2D,
  shape: MosaicShape,
  { crop, screen, picture }: ScreenshotView
): void {
  const scaleX = picture.width / screen.width
  const scaleY = picture.height / screen.height
  const rect = normalizeRect(shape.from, shape.to)
  // Outward to whole pixels: a half-covered edge would leave a readable line.
  const left = Math.max(0, Math.floor(rect.x * scaleX) - crop.x)
  const top = Math.max(0, Math.floor(rect.y * scaleY) - crop.y)
  const right = Math.min(crop.width, Math.ceil((rect.x + rect.width) * scaleX) - crop.x)
  const bottom = Math.min(crop.height, Math.ceil((rect.y + rect.height) * scaleY) - crop.y)
  if (right <= left || bottom <= top) {
    return
  }
  const region = ctx.getImageData(left, top, right - left, bottom - top)
  const block = Math.max(MOSAIC_BLOCK, Math.round(MOSAIC_BLOCK * scaleX))
  pixelate(region.data, region.width, region.height, block, shape.id)
  ctx.putImageData(region, left, top)
}

/** Paints marks over a picture already in `ctx`; mosaics replace the pixels, marks under them included. */
export function paintShapes(
  ctx: CanvasRenderingContext2D,
  shapes: readonly ScreenshotShape[],
  view: ScreenshotView
): void {
  for (const shape of shapes) {
    if (shape.kind === 'mosaic') {
      paintMosaic(ctx, shape, view)
      continue
    }
    ctx.save()
    ctx.setTransform(
      view.picture.width / view.screen.width,
      0,
      0,
      view.picture.height / view.screen.height,
      -view.crop.x,
      -view.crop.y
    )
    drawShape(ctx, shape)
    ctx.restore()
  }
}

/** The finished region at the screen's own pixel size: what is previewed is exactly what is exported. */
export function paintScreenshot(
  canvas: HTMLCanvasElement,
  picture: HTMLCanvasElement,
  shapes: readonly ScreenshotShape[],
  view: ScreenshotView
): void {
  const { crop } = view
  if (canvas.width !== crop.width || canvas.height !== crop.height) {
    canvas.width = crop.width
    canvas.height = crop.height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Screenshot canvas unavailable')
  }
  ctx.drawImage(picture, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height)
  paintShapes(ctx, shapes, view)
}

export async function encodeScreenshot(
  picture: HTMLCanvasElement,
  shapes: readonly ScreenshotShape[],
  view: ScreenshotView
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  try {
    paintScreenshot(canvas, picture, shapes, view)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) {
      throw new Error('Screenshot could not be encoded')
    }
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
