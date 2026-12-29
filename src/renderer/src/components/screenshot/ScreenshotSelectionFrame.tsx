import type { NormalizedRect } from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import type { ScreenshotSize } from './screenshot-geometry'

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

/** The region's outline, handles and size, with the rest of the screen dimmed. */
export function ScreenshotSelectionFrame({
  selection,
  settled,
  pixels,
  sizeInside
}: {
  selection: NormalizedRect
  settled: boolean
  pixels: ScreenshotSize
  sizeInside: boolean
}): React.JSX.Element {
  return (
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
        {pixels.width} × {pixels.height}
      </span>
    </div>
  )
}
