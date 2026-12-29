import {
  normalizeRect,
  type MarkupPoint,
  type NormalizedRect
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'

export type ScreenshotSize = { width: number; height: number }
export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export type SelectionZone = ResizeHandle | 'edge' | 'inside' | 'outside'

const HANDLE_REACH = 8
const EDGE_REACH = 5
const TOOLBAR_GAP = 8

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

/** What a press at `point` acts on: a resize handle, the border that moves, the picture, or nothing. */
export function selectionZoneAt(point: MarkupPoint, rect: NormalizedRect): SelectionZone {
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= HANDLE_REACH
  const vertical = near(point.y, rect.y) ? 'n' : near(point.y, bottom) ? 's' : ''
  const horizontal = near(point.x, rect.x) ? 'w' : near(point.x, right) ? 'e' : ''
  if (vertical && horizontal) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: n|s joined to w|e is always a corner.
    return `${vertical}${horizontal}` as ResizeHandle
  }
  if (vertical && near(point.x, rect.x + rect.width / 2)) {
    return vertical
  }
  if (horizontal && near(point.y, rect.y + rect.height / 2)) {
    return horizontal
  }
  const within = (reach: number): boolean =>
    point.x >= rect.x - reach &&
    point.x <= right + reach &&
    point.y >= rect.y - reach &&
    point.y <= bottom + reach
  if (within(-EDGE_REACH)) {
    return 'inside'
  }
  return within(EDGE_REACH) ? 'edge' : 'outside'
}

export function moveSelection(
  rect: NormalizedRect,
  dx: number,
  dy: number,
  screen: ScreenshotSize
): NormalizedRect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, screen.width - rect.width),
    y: clamp(rect.y + dy, 0, screen.height - rect.height)
  }
}

/** Drags one handle to `point`; crossing the opposite side flips the region instead of collapsing it. */
export function resizeSelection(
  rect: NormalizedRect,
  handle: ResizeHandle,
  point: MarkupPoint,
  screen: ScreenshotSize
): NormalizedRect {
  const x = clamp(point.x, 0, screen.width)
  const y = clamp(point.y, 0, screen.height)
  const from = { x: rect.x, y: rect.y }
  const to = { x: rect.x + rect.width, y: rect.y + rect.height }
  if (handle.includes('w')) {
    from.x = x
  }
  if (handle.includes('e')) {
    to.x = x
  }
  if (handle.includes('n')) {
    from.y = y
  }
  if (handle.includes('s')) {
    to.y = y
  }
  return normalizeRect(from, to)
}

/** The whole picture pixels a screen region covers, for a picture `scale` times the screen's size. */
export function selectionPixels(
  rect: NormalizedRect,
  screen: ScreenshotSize,
  picture: ScreenshotSize
): NormalizedRect {
  const scaleX = picture.width / screen.width
  const scaleY = picture.height / screen.height
  const x = clamp(Math.round(rect.x * scaleX), 0, picture.width - 1)
  const y = clamp(Math.round(rect.y * scaleY), 0, picture.height - 1)
  return {
    x,
    y,
    width: Math.max(1, clamp(Math.round((rect.x + rect.width) * scaleX), 0, picture.width) - x),
    height: Math.max(1, clamp(Math.round((rect.y + rect.height) * scaleY), 0, picture.height) - y)
  }
}

/** Below the region, else above it, else inside its bottom edge; always fully on screen. */
export function placeScreenshotToolbar(
  rect: NormalizedRect,
  toolbar: ScreenshotSize,
  screen: ScreenshotSize,
  topInset: number
): { left: number; top: number; side: 'below' | 'above' | 'inside' } {
  const left = clamp(
    rect.x + rect.width - toolbar.width,
    TOOLBAR_GAP,
    Math.max(TOOLBAR_GAP, screen.width - toolbar.width - TOOLBAR_GAP)
  )
  const bottom = rect.y + rect.height
  const lowest = screen.height - toolbar.height - TOOLBAR_GAP
  const highest = topInset + TOOLBAR_GAP
  const below = Math.max(bottom + TOOLBAR_GAP, highest)
  if (below <= lowest) {
    return { left, top: below, side: 'below' }
  }
  const above = rect.y - toolbar.height - TOOLBAR_GAP
  if (above >= highest) {
    return { left, top: above, side: 'above' }
  }
  return { left, top: Math.max(highest, Math.min(lowest, bottom)), side: 'inside' }
}
