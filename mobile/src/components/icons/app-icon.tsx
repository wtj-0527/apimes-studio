import type { IconSvgObject } from '@hugeicons/core-free-icons/types'
import { createElement, memo, type ComponentType } from 'react'
import Svg, { Circle, Ellipse, Path, Rect, type SvgProps } from 'react-native-svg'

// Hugeicons draws at 1.5 where Lucide drew at 2; scaling keeps each call site's tuned weight.
const STROKE_SCALE = 0.75
const DEFAULT_STROKE_WIDTH = 2
// A crowded row must not squeeze a glyph below its size.
const NO_SHRINK = { flexShrink: 0 } as const

export type AppIconProps = Omit<
  SvgProps,
  'width' | 'height' | 'viewBox' | 'color' | 'strokeWidth'
> & {
  size?: number
  color?: string
  /** On Lucide's scale (2 is the default weight). */
  strokeWidth?: number
}

export type AppIcon = ComponentType<AppIconProps>

// Looked up per render so a test's partial SVG mock only needs the shapes it draws.
function shapeFor(tag: string): ComponentType<object> | null {
  switch (tag) {
    case 'path':
      return Path
    case 'circle':
      return Circle
    case 'ellipse':
      return Ellipse
    case 'rect':
      return Rect
    default:
      return null
  }
}

/** One Hugeicons glyph as a component with Lucide's props, so every call site keeps its size, colour and weight. */
export function appIcon(data: IconSvgObject, displayName: string): AppIcon {
  function Glyph({
    size = 24,
    color = 'currentColor',
    strokeWidth = DEFAULT_STROKE_WIDTH,
    fill = 'none',
    style,
    ...rest
  }: AppIconProps) {
    const stroke = strokeWidth * STROKE_SCALE
    return (
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        color={color}
        fill={fill}
        style={[NO_SHRINK, style]}
        {...rest}
      >
        {data.map(([tag, attrs], index) => {
          const shape = shapeFor(tag)
          if (!shape) {
            return null
          }
          const { key: _key, ...shapeAttrs } = attrs
          return createElement(shape, {
            ...shapeAttrs,
            key: index,
            ...('strokeWidth' in shapeAttrs ? { strokeWidth: stroke } : null),
            ...(fill !== 'none' && !('fill' in shapeAttrs) ? { fill } : null)
          })
        })}
      </Svg>
    )
  }
  Glyph.displayName = displayName
  return memo(Glyph)
}
