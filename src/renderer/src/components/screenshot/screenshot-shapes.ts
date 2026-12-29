import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import {
  commitShape,
  setShapes,
  type MarkupDocument,
  type MarkupPoint,
  type TextShape
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import type { ScreenshotShape } from './screenshot-paint'
import { screenshotTextBox } from './screenshot-text-box'

export type DrawnShapeKind = Exclude<ScreenshotShape['kind'], 'text'>

/** The topmost text under `point`. */
export function textAt(
  shapes: readonly ScreenshotShape[],
  point: MarkupPoint
): TextShape | undefined {
  return shapes.findLast((shape): shape is TextShape => {
    const box = shape.kind === 'text' ? screenshotTextBox(shape) : null
    return (
      box !== null &&
      point.x >= box.x &&
      point.x <= box.x + box.width &&
      point.y >= box.y &&
      point.y <= box.y + box.height
    )
  })
}

/** `doc` with `next` added or replaced; blank text removes it. */
export function withText(
  doc: MarkupDocument<ScreenshotShape>,
  next: TextShape
): MarkupDocument<ScreenshotShape> {
  const existing = doc.shapes.some((shape) => shape.id === next.id)
  if (!next.text.trim()) {
    return existing
      ? setShapes(
          doc,
          doc.shapes.filter((shape) => shape.id !== next.id)
        )
      : doc
  }
  return existing
    ? setShapes(
        doc,
        doc.shapes.map((shape) => (shape.id === next.id ? next : shape))
      )
    : commitShape<ScreenshotShape>(doc, next)
}

/** The shape being dragged, carried on to `to`; starts one when there is none yet. */
export function extendShape(
  current: ScreenshotShape | null,
  kind: DrawnShapeKind,
  from: MarkupPoint,
  to: MarkupPoint,
  { color, width }: { color: string; width: number }
): ScreenshotShape {
  if (current?.kind === 'pen') {
    return { ...current, points: [...current.points, to] }
  }
  if (current && current.kind !== 'text') {
    return { ...current, to }
  }
  const id = createNonSecureContextUuid()
  if (kind === 'pen') {
    return { id, kind, color, width, points: [from, to] }
  }
  return kind === 'mosaic' ? { id, kind, from, to } : { id, kind, color, width, from, to }
}
