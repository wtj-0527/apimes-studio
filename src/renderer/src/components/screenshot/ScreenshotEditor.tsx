import { useLayoutEffect, useRef, useState } from 'react'
import type { ScreenshotOverlayFrame } from '#shared/screenshot/screenshot-contract'
import {
  placeScreenshotToolbar,
  selectionPixels,
  type ScreenshotSize,
  type SelectionZone
} from './screenshot-geometry'
import { encodeScreenshot } from './screenshot-paint'
import { ScreenshotSelectionFrame } from './ScreenshotSelectionFrame'
import { ScreenshotTextField } from './ScreenshotTextField'
import { ScreenshotToolbar } from './ScreenshotToolbar'
import { useScreenshotCanvases } from './use-screenshot-canvases'
import {
  useScreenshotEditor,
  type ScreenshotEditorSeed,
  type ScreenshotTool
} from './use-screenshot-editor'
import { useScreenshotKeys } from './use-screenshot-keys'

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
  const rootRef = useRef<HTMLDivElement>(null)
  const pictureRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLCanvasElement>(null)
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

  const { x = 0, y = 0, width = 0, height = 0 } = crop ?? {}
  useScreenshotCanvases({ pictureRef, previewRef, frame, screen, crop, shapes, draft, onPainted })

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

  useScreenshotKeys(editor, frame.mac, onCancel)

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
          <ScreenshotSelectionFrame
            selection={selection}
            settled={settled}
            pixels={{ width, height }}
            sizeInside={sizeInside}
          />
          {editing ? (
            <ScreenshotTextField
              key={editing.id}
              ref={textRef}
              editing={editing}
              color={editor.color}
              fontSize={editor.fontSize}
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
