import { useRef, useState } from 'react'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { useLatestHandler } from '@/lib/use-latest-handler'
import {
  canRedo,
  canUndo,
  commitShape,
  createMarkupDocument,
  DEFAULT_MARKUP_COLOR,
  DEFAULT_MARKUP_WIDTH,
  redoShape,
  setShapes,
  undoShape,
  type MarkupDocument,
  type MarkupPoint,
  type NormalizedRect,
  type TextShape
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import {
  moveSelection,
  resizeSelection,
  selectionZoneAt,
  type ResizeHandle,
  type ScreenshotSize,
  type SelectionZone
} from './screenshot-geometry'
import type { ScreenshotShape } from './screenshot-paint'
import { screenshotTextBox } from './screenshot-text-box'

export type ScreenshotTool = ScreenshotShape['kind']
export type EditedText = { id: string; at: MarkupPoint; text: string }

export const SCREENSHOT_FONT_SIZES = [18, 24, 32] as const

// Travel below this is a click: it opens text or finishes on a double-click instead of leaving a dot.
const DRAG_SLOP = 3
const MIN_SELECTION = 4

type Drag = {
  pointerId: number
  start: MarkupPoint
  moved: boolean
  /** What the drag has made so far; rendered state can lag behind the pointer. */
  draft: ScreenshotShape | null
  rect: NormalizedRect | null
  action:
    | { kind: 'select' }
    | { kind: 'move'; rect: NormalizedRect }
    | { kind: 'resize'; rect: NormalizedRect; handle: ResizeHandle }
    | { kind: 'draw'; tool: Exclude<ScreenshotTool, 'text'> }
    | { kind: 'click' }
}

export type ScreenshotEditorSeed = {
  selection?: NormalizedRect
  shapes?: ScreenshotShape[]
  tool?: ScreenshotTool
  editing?: EditedText
}

function textAt(shapes: readonly ScreenshotShape[], point: MarkupPoint): TextShape | undefined {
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

export function useScreenshotEditor({
  screen,
  seed,
  onClaim,
  onFinish
}: {
  screen: ScreenshotSize
  seed?: ScreenshotEditorSeed
  onClaim: () => void
  onFinish: (selection: NormalizedRect, shapes: ScreenshotShape[]) => void
}) {
  const [selection, setSelection] = useState<NormalizedRect | null>(seed?.selection ?? null)
  const [settled, setSettled] = useState(seed?.selection !== undefined)
  const [doc, setDoc] = useState<MarkupDocument<ScreenshotShape>>(() => ({
    ...createMarkupDocument<ScreenshotShape>(),
    shapes: seed?.shapes ?? []
  }))
  const [draft, setDraft] = useState<ScreenshotShape | null>(null)
  const [tool, setTool] = useState<ScreenshotTool | null>(seed?.tool ?? null)
  const [color, setColor] = useState(DEFAULT_MARKUP_COLOR)
  const [width, setWidth] = useState(DEFAULT_MARKUP_WIDTH)
  const [fontSize, setFontSize] = useState<number>(SCREENSHOT_FONT_SIZES[1])
  const [editing, setEditing] = useState<EditedText | null>(seed?.editing ?? null)
  const [hover, setHover] = useState<SelectionZone>('outside')
  const textRef = useRef<HTMLTextAreaElement>(null)
  const dragRef = useRef<Drag | null>(null)

  /** The document with the open text box's words in it. */
  const withEditedText = (): MarkupDocument<ScreenshotShape> => {
    if (!editing) {
      return doc
    }
    const text = (textRef.current?.value ?? editing.text).trimEnd()
    const existing = doc.shapes.some((shape) => shape.id === editing.id)
    if (!text.trim()) {
      return existing
        ? setShapes(
            doc,
            doc.shapes.filter((shape) => shape.id !== editing.id)
          )
        : doc
    }
    const next: TextShape = { id: editing.id, kind: 'text', at: editing.at, text, color, fontSize }
    return existing
      ? setShapes(
          doc,
          doc.shapes.map((shape) => (shape.id === next.id ? next : shape))
        )
      : commitShape<ScreenshotShape>(doc, next)
  }

  const closeText = useLatestHandler(() => {
    if (editing) {
      setDoc(withEditedText())
      setEditing(null)
    }
  })

  const openText = (point: MarkupPoint, existing: TextShape | undefined): void => {
    setTool('text')
    if (existing) {
      setColor(existing.color)
      setFontSize(existing.fontSize)
      setEditing({ id: existing.id, at: existing.at, text: existing.text })
      return
    }
    // The press lands on the first line's middle.
    const at = { x: point.x, y: point.y - fontSize / 2 }
    setEditing({ id: createNonSecureContextUuid(), at, text: '' })
  }

  const actionFor = (zone: SelectionZone): Drag['action'] | null => {
    if (!selection || (zone === 'outside' && doc.shapes.length === 0)) {
      return { kind: 'select' }
    }
    if (zone === 'outside') {
      return null
    }
    if (zone === 'inside') {
      if (tool === 'text') {
        return { kind: 'click' }
      }
      return tool ? { kind: 'draw', tool } : { kind: 'move', rect: selection }
    }
    return zone === 'edge'
      ? { kind: 'move', rect: selection }
      : { kind: 'resize', rect: selection, handle: zone }
  }

  const press = (pointerId: number, point: MarkupPoint): boolean => {
    if (dragRef.current) {
      return false
    }
    if (editing) {
      closeText()
      return false
    }
    const action = actionFor(selection ? selectionZoneAt(point, selection) : 'outside')
    if (!action) {
      return false
    }
    if (action.kind === 'select') {
      onClaim()
      setSettled(false)
      setSelection(null)
    }
    dragRef.current = {
      pointerId,
      start: point,
      moved: false,
      draft: null,
      rect: action.kind === 'select' ? null : selection,
      action
    }
    return true
  }

  const drawTo = (
    current: ScreenshotShape | null,
    kind: Exclude<ScreenshotTool, 'text'>,
    from: MarkupPoint,
    to: MarkupPoint
  ): ScreenshotShape => {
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

  const move = (pointerId: number, point: MarkupPoint): void => {
    const drag = dragRef.current
    if (!drag) {
      setHover(selection && settled ? selectionZoneAt(point, selection) : 'outside')
      return
    }
    if (drag.pointerId !== pointerId) {
      return
    }
    const { start, action } = drag
    if (!drag.moved && Math.hypot(point.x - start.x, point.y - start.y) < DRAG_SLOP) {
      return
    }
    drag.moved = true
    if (action.kind === 'draw') {
      drag.draft = drawTo(drag.draft, action.tool, start, point)
      setDraft(drag.draft)
      return
    }
    if (action.kind === 'select') {
      drag.rect = resizeSelection({ ...start, width: 0, height: 0 }, 'se', point, screen)
    } else if (action.kind === 'move') {
      drag.rect = moveSelection(action.rect, point.x - start.x, point.y - start.y, screen)
    } else if (action.kind === 'resize') {
      drag.rect = resizeSelection(action.rect, action.handle, point, screen)
    }
    setSelection(drag.rect)
  }

  const release = (pointerId: number, point: MarkupPoint | null): void => {
    const drag = dragRef.current
    if (drag?.pointerId !== pointerId) {
      return
    }
    // The last move can be merged into the release; without it a mosaic would stop short of the pointer.
    if (point) {
      move(pointerId, point)
    }
    dragRef.current = null
    setDraft(null)
    if (drag.draft && point) {
      setDoc(commitShape(doc, drag.draft))
    }
    const { action, rect } = drag
    if (rect && (rect.width < MIN_SELECTION || rect.height < MIN_SELECTION)) {
      setSelection(action.kind === 'resize' ? action.rect : null)
    }
    setSettled(true)
    if (!drag.moved && point && action.kind !== 'select') {
      const existing = textAt(doc.shapes, drag.start)
      if (existing || action.kind === 'click') {
        openText(drag.start, existing)
      }
    }
  }

  const finish = useLatestHandler(() => {
    if (selection && settled && !dragRef.current) {
      onFinish(selection, withEditedText().shapes)
    }
  })

  return {
    selection,
    settled: settled && selection !== null,
    shapes: editing ? doc.shapes.filter((shape) => shape.id !== editing.id) : doc.shapes,
    draft,
    tool,
    color,
    width,
    fontSize,
    editing,
    hover,
    textRef,
    canUndo: canUndo(doc),
    canRedo: canRedo(doc),
    /** Picking the active tool again puts it down, so a drag inside moves the region. */
    chooseTool: (next: ScreenshotTool) => {
      closeText()
      setTool(tool === next ? null : next)
    },
    setColor,
    setWidth,
    setFontSize,
    undo: useLatestHandler(() => {
      if (editing) {
        setEditing(null)
      } else {
        setDoc(undoShape(doc))
      }
    }),
    redo: useLatestHandler(() => setDoc(redoShape(doc))),
    press,
    move,
    release,
    closeText,
    finish
  }
}
