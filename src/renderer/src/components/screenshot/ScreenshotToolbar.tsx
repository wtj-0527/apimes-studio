import { Check, Grid3x3, Redo2, Undo2, X, type LucideIcon } from 'lucide-react'
import {
  MARKUP_COLORS,
  MARKUP_WIDTHS
} from '@/components/browser-pane/annotate/drawing/markup-drawing-model'
import { markupToolItems } from '@/components/browser-pane/annotate/markup-tools/MarkupToolbar'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SCREENSHOT_FONT_SIZES, type ScreenshotTool } from './use-screenshot-editor'

const DRAWING_TOOLS = ['rect', 'arrow', 'pen', 'text'] as const

function ToolbarButton({
  label,
  shortcut,
  icon: Icon,
  variant = 'ghost',
  pressed,
  disabled,
  onClick
}: {
  label: string
  shortcut?: string
  icon: LucideIcon | React.ComponentType<{ className?: string }>
  variant?: 'ghost' | 'secondary' | 'default'
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size="icon-sm"
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
        {shortcut ? <span className="ml-2 opacity-60">{shortcut}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}

const Divider = (): React.JSX.Element => <span aria-hidden className="mx-1 h-5 w-px bg-border" />

export type ScreenshotToolbarProps = {
  tool: ScreenshotTool | null
  color: string
  width: number
  fontSize: number
  canUndo: boolean
  canRedo: boolean
  mac: boolean
  onTool: (tool: ScreenshotTool) => void
  onColor: (color: string) => void
  onWidth: (width: number) => void
  onFontSize: (fontSize: number) => void
  onUndo: () => void
  onRedo: () => void
  onCancel: () => void
  onFinish: () => void
}

export function ScreenshotToolbar({
  tool,
  color,
  width,
  fontSize,
  canUndo,
  canRedo,
  mac,
  onTool,
  onColor,
  onWidth,
  onFontSize,
  onUndo,
  onRedo,
  onCancel,
  onFinish
}: ScreenshotToolbarProps): React.JSX.Element {
  const t = useTranslate()
  const items = markupToolItems(t)
  const sizes = tool === 'text' ? SCREENSHOT_FONT_SIZES : MARKUP_WIDTHS
  const size = tool === 'text' ? fontSize : width
  const chooseSize = tool === 'text' ? onFontSize : onWidth
  return (
    <div
      role="toolbar"
      aria-label={t('screenshot.toolbar', 'Screenshot tools')}
      className="rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-floating"
    >
      <div className="flex items-center gap-0.5">
        {DRAWING_TOOLS.map((kind) => {
          const item = items.find((entry) => entry.kind === kind)
          return item ? (
            <ToolbarButton
              key={kind}
              label={item.label}
              icon={item.icon}
              variant={tool === kind ? 'secondary' : 'ghost'}
              pressed={tool === kind}
              onClick={() => onTool(kind)}
            />
          ) : null
        })}
        <ToolbarButton
          label={t('screenshot.mosaic', 'Mosaic')}
          icon={Grid3x3}
          variant={tool === 'mosaic' ? 'secondary' : 'ghost'}
          pressed={tool === 'mosaic'}
          onClick={() => onTool('mosaic')}
        />
        <Divider />
        <ToolbarButton
          label={t('auto.components.browser-pane.markup.undo', 'Undo')}
          shortcut={mac ? '⌘Z' : 'Ctrl+Z'}
          icon={Undo2}
          disabled={!canUndo}
          onClick={onUndo}
        />
        <ToolbarButton
          label={t('auto.components.browser-pane.markup.redo', 'Redo')}
          shortcut={mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'}
          icon={Redo2}
          disabled={!canRedo}
          onClick={onRedo}
        />
        <Divider />
        <ToolbarButton
          label={t('common.cancel', 'Cancel')}
          shortcut="Esc"
          icon={X}
          onClick={onCancel}
        />
        <ToolbarButton
          label={t('screenshot.done', 'Done')}
          shortcut={mac ? '↩' : 'Enter'}
          icon={Check}
          variant="default"
          onClick={onFinish}
        />
      </div>
      {tool && tool !== 'mosaic' ? (
        <div className="mt-1 flex items-center gap-1 border-t border-border px-1 pt-1.5 pb-0.5">
          {MARKUP_COLORS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              aria-pressed={color === swatch}
              onClick={() => onColor(swatch)}
              className={cn(
                'size-5 rounded-full border',
                color === swatch ? 'border-ring ring-2 ring-ring' : 'border-border'
              )}
              style={{ backgroundColor: swatch }}
            />
          ))}
          <Divider />
          {sizes.map((option, index) => (
            <button
              key={option}
              type="button"
              aria-label={t('auto.components.browser-pane.markup.widthOption', '{{value0}} px', {
                value0: option
              })}
              aria-pressed={size === option}
              onClick={() => chooseSize(option)}
              className={cn(
                'flex size-6 items-center justify-center rounded-sm border',
                size === option ? 'border-ring bg-accent' : 'border-transparent hover:bg-accent'
              )}
            >
              {tool === 'text' ? (
                <span
                  aria-hidden
                  className={cn(
                    'leading-none font-semibold',
                    ['text-2xs', 'text-sm', 'text-lg'][index]
                  )}
                >
                  A
                </span>
              ) : (
                <span
                  aria-hidden
                  className="rounded-full bg-foreground"
                  style={{ width: option + 2, height: option + 2 }}
                />
              )}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
