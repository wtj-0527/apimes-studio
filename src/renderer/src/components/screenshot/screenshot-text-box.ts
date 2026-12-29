import type {
  NormalizedRect,
  TextShape
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import {
  TEXT_FONT_FAMILY,
  TEXT_LINE_HEIGHT,
  textInkBox
} from '@/components/browser-pane/annotate/drawing/markup-shape-render'

let measuring: CanvasRenderingContext2D | null = null

function measuringContext(): CanvasRenderingContext2D | null {
  measuring ??= document.createElement('canvas').getContext('2d')
  return measuring
}

export function screenshotTextBox(shape: TextShape): NormalizedRect | null {
  const ctx = measuringContext()
  return ctx ? textInkBox(ctx, shape) : null
}

/** Where a text field's top goes so its first line sits exactly where canvas paints text at `y`. */
export function textBoxTop(y: number, fontSize: number): number {
  const ctx = measuringContext()
  if (!ctx) {
    return y
  }
  ctx.font = `600 ${fontSize}px ${TEXT_FONT_FAMILY}`
  ctx.textBaseline = 'top'
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('A')
  // CSS centres the font's full height in the line; canvas hangs it from the letters' top.
  return y - ascent - (fontSize * TEXT_LINE_HEIGHT - (ascent + descent)) / 2
}
