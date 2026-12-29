import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { ScreenshotOverlayFrame } from '#shared/screenshot/screenshot-contract'
import type { NormalizedRect } from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import type { ScreenshotSize } from './screenshot-geometry'
import {
  drawFrozenFrame,
  paintScreenshot,
  paintShapes,
  type ScreenshotShape
} from './screenshot-paint'

/** Keeps the frozen picture and the marked region drawn. */
export function useScreenshotCanvases({
  pictureRef,
  previewRef,
  frame,
  screen,
  crop,
  shapes,
  draft,
  onPainted
}: {
  pictureRef: RefObject<HTMLCanvasElement | null>
  previewRef: RefObject<HTMLCanvasElement | null>
  frame: ScreenshotOverlayFrame
  screen: ScreenshotSize
  /** The selected region in the picture's own pixels. */
  crop: NormalizedRect | null
  shapes: ScreenshotShape[]
  draft: ScreenshotShape | null
  onPainted?: () => void
}): void {
  const committedRef = useRef<HTMLCanvasElement | null>(null)
  const { x = 0, y = 0, width = 0, height = 0 } = crop ?? {}
  const marked = shapes.length > 0 || draft !== null

  const painted = useLatestHandler(() => onPainted?.())
  useLayoutEffect(() => {
    if (pictureRef.current) {
      drawFrozenFrame(pictureRef.current, frame)
      painted()
    }
  }, [frame, painted, pictureRef])

  // Finished marks are painted once; a drag then costs one copy plus the mark being drawn.
  useLayoutEffect(() => {
    const picture = pictureRef.current
    if (!picture || shapes.length === 0 || width === 0) {
      return
    }
    const committed = committedRef.current ?? document.createElement('canvas')
    committedRef.current = committed
    const view = { crop: { x, y, width, height }, screen, picture: frame }
    paintScreenshot(committed, picture, shapes, view)
  }, [frame, height, pictureRef, screen, shapes, width, x, y])
  useLayoutEffect(() => {
    const [picture, preview] = [pictureRef.current, previewRef.current]
    if (!picture || !preview || !marked || width === 0) {
      return
    }
    const view = { crop: { x, y, width, height }, screen, picture: frame }
    if (shapes.length === 0 || !committedRef.current) {
      paintScreenshot(preview, picture, draft ? [draft] : [], view)
      return
    }
    paintScreenshot(preview, committedRef.current, [], {
      ...view,
      crop: { x: 0, y: 0, width, height }
    })
    const ctx = preview.getContext('2d')
    if (ctx && draft) {
      paintShapes(ctx, [draft], view)
    }
  }, [draft, frame, height, marked, pictureRef, previewRef, screen, shapes, width, x, y])
}
