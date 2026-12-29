import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  TEXT_FONT_FAMILY,
  TEXT_LINE_HEIGHT
} from '@/components/browser-pane/annotate/drawing/markup-shape-render'
import { useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import type { ScreenshotOverlayFrame } from '#shared/screenshot/screenshot-contract'
import {
  placeScreenshotToolbar,
  selectionPixels,
  type ScreenshotSize,
  type SelectionZone
} from './screenshot-geometry'
import { drawFrozenFrame, encodeScreenshot, paintScreenshot, paintShapes } from './screenshot-paint'
import { textBoxTop } from './screenshot-text-box'
import { ScreenshotToolbar } from './ScreenshotToolbar'
import {
  useScreenshotEditor,
  type ScreenshotEditorSeed,
  type ScreenshotTool
} from './use-screenshot-editor'

const HANDLES = [
  'top-0 left-0',
  'top-0 left-1/2',
  'top-0 left-full',
  'top-1/2 left-full',
  'top-full left-full',
  'top-full left-1/2',
  'top-full left-0',
  'top-1/2 left-0'
]

function cursorFor(zone: SelectionZone, tool: ScreenshotTool | null): string {
  switch (zone) {
    case 'nw':
    case 'se':
      return 'nwse-resize'
    case 'ne':
    case 'sw':
      return 'nesw-resize'
    case 'n':
    case 's':
      return 'ns-resize'
    case 'e':
    case 'w':
      return 'ew-resize'
    case 'edge':
      return 'move'
    case 'inside':
      return tool === null ? 'move' : tool === 'text' ? 'text' : 'crosshair'
    case 'outside':
      return 'crosshair'
  }
}

/** Region picker and marking tools over one display's frozen picture. */
export function ScreenshotEditor({
  frame,
  screen,
  seed,
  onPainted,
  onClaim,
  onFinish,
  onCancel
}: {
  frame: ScreenshotOverlayFrame
  /** The display's size in CSS pixels, which this fills. */
  screen: ScreenshotSize
  seed?: ScreenshotEditorSeed
  onPainted?: () => void
  onClaim: () => void
  onFinish: (png: Uint8Array | null) => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  const pictureRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const committedRef = useRef<HTMLCanvasElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const finishingRef = useRef(false)
  const [toolbarSize, setToolbarSize] = useState<ScreenshotSize | null>(null)

  const editor = useScreenshotEditor({
    screen,
    seed,
    onClaim,
    onFinish: (selection, shapes) => {
      const picture = pictureRef.current
      if (!picture || finishingRef.current) {
        return
      }
      finishingRef.current = true
      const crop = selectionPixels(selection, screen, frame)
      void encodeScreenshot(picture, shapes, { crop, screen, picture: frame }).then(onFinish, () =>
        onFinish(null)
      )
    }
  })
  const { selection, settled, shapes, draft, editing } = editor
  const crop = selection ? selectionPixels(selection, screen, frame) : null
  const marked = shapes.length > 0 || draft !== null

  const painted = useLatestHandler(() => onPainted?.())
  useLayoutEffect(() => {
    if (pictureRef.current) {
      drawFrozenFrame(pictureRef.current, frame)
      painted()
    }
  }, [frame, painted])

  const { x = 0, y = 0, width = 0, height = 0 } = crop ?? {}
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
  }, [frame, height, screen, shapes, width, x, y])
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
  }, [draft, frame, height, marked, screen, shapes, width, x, y])

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    if (!toolbar) {
      return undefined
    }
    const measure = (): void =>
      setToolbarSize({ width: toolbar.offsetWidth, height: toolbar.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [settled])

  const { textRef } = editor
  const editingId = editing?.id
  useLayoutEffect(() => {
    const field = textRef.current
    if (editingId && field) {
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    } else {
      rootRef.current?.focus()
    }
  }, [editingId, textRef])

  const onKeyDown = useLatestHandler((event: KeyboardEvent) => {
    // An input method's own Enter and Esc pick or drop a candidate.
    if (event.isComposing || event.keyCode === 229) {
      return
    }
    const command = frame.mac ? event.metaKey : event.ctrlKey
    if (event.key === 'Escape') {
      event.preventDefault()
      if (editing) {
        editor.closeText()
      } else {
        onCancel()
      }
    } else if (editing) {
      // Enter is a new line and undo is the text box's own.
    } else if (event.key === 'Enter') {
      // A button reached with Tab keeps its own Enter.
      if (!(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        editor.finish()
      }
    } else if (command && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) {
        editor.redo()
      } else {
        editor.undo()
      }
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onKeyDown])

  const pointOf = (event: React.PointerEvent): { x: number; y: number } => {
    const box = rootRef.current?.getBoundingClientRect()
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) }
  }
  const place =
    selection && toolbarSize
      ? placeScreenshotToolbar(selection, toolbarSize, screen, frame.topInset)
      : null
  // Above the region, unless the toolbar or the screen edge is there.
  const sizeInside =
    selection !== null && (selection.y < frame.topInset + 28 || place?.side === 'above')

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="relative touch-none overflow-hidden outline-none select-none"
      style={{
        width: screen.width,
        height: screen.height,
        cursor: cursorFor(editor.hover, editor.tool)
      }}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button === 0 && editor.press(event.pointerId, pointOf(event))) {
          event.currentTarget.setPointerCapture(event.pointerId)
        }
      }}
      onPointerMove={(event) => editor.move(event.pointerId, pointOf(event))}
      onPointerUp={(event) => editor.release(event.pointerId, pointOf(event))}
      onPointerCancel={(event) => editor.release(event.pointerId, null)}
      onDoubleClick={() => {
        if (editor.hover === 'inside' && !editing) {
          editor.finish()
        }
      }}
    >
      <canvas ref={pictureRef} className="absolute inset-0 size-full" />
      {selection === null ? (
        <div className="pointer-events-none absolute inset-0 bg-black/40" />
      ) : (
        <>
          {marked ? (
            <canvas
              ref={previewRef}
              className="pointer-events-none absolute"
              style={{
                left: (x * screen.width) / frame.width,
                top: (y * screen.height) / frame.height,
                width: (width * screen.width) / frame.width,
                height: (height * screen.height) / frame.height
              }}
            />
          ) : null}
          <div
            className="pointer-events-none absolute outline outline-white"
            style={{
              left: selection.x,
              top: selection.y,
              width: selection.width,
              height: selection.height,
              boxShadow: '0 0 0 100vmax rgb(0 0 0 / 40%)'
            }}
          >
            {settled
              ? HANDLES.map((position) => (
                  <span
                    key={position}
                    className={`absolute size-2 -translate-1/2 rounded-full border border-black/40 bg-white ${position}`}
                  />
                ))
              : null}
            <span
              className={`absolute left-0 rounded-sm bg-black/70 px-1.5 py-0.5 text-xs whitespace-nowrap text-white tabular-nums ${
                sizeInside ? 'top-1 ml-1' : 'bottom-full mb-1.5'
              }`}
            >
              {width} × {height}
            </span>
          </div>
          {editing ? (
            <ImeTextarea
              ref={textRef}
              key={editing.id}
              defaultValue={editing.text}
              rows={1}
              spellCheck={false}
              aria-label={t('auto.components.browser-pane.markup.textInput', 'Annotation text')}
              onPointerDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              className="absolute min-w-4 cursor-text resize-none overflow-hidden border-0 bg-transparent p-0 whitespace-pre outline outline-offset-4 outline-ring outline-dashed [field-sizing:content]"
              style={{
                left: editing.at.x,
                top: textBoxTop(editing.at.y, editor.fontSize),
                color: editor.color,
                fontSize: editor.fontSize,
                fontWeight: 600,
                fontFamily: TEXT_FONT_FAMILY,
                lineHeight: TEXT_LINE_HEIGHT,
                textShadow:
                  editor.color === '#ffffff'
                    ? '0 0 3px rgb(0 0 0 / 70%)'
                    : '0 0 3px rgb(255 255 255 / 90%), 0 0 2px rgb(255 255 255 / 90%)'
              }}
            />
          ) : null}
          {settled ? (
            <div
              ref={toolbarRef}
              className="absolute cursor-default"
              style={{
                left: place?.left ?? 0,
                top: place?.top ?? 0,
                visibility: place ? undefined : 'hidden'
              }}
              // Keeps the caret in an open text box while its colour or size changes.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <ScreenshotToolbar
                tool={editor.tool}
                color={editor.color}
                width={editor.width}
                fontSize={editor.fontSize}
                canUndo={editor.canUndo || editing !== null}
                canRedo={editor.canRedo}
                mac={frame.mac}
                onTool={editor.chooseTool}
                onColor={editor.setColor}
                onWidth={editor.setWidth}
                onFontSize={editor.setFontSize}
                onUndo={editor.undo}
                onRedo={editor.redo}
                onCancel={onCancel}
                onFinish={editor.finish}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
