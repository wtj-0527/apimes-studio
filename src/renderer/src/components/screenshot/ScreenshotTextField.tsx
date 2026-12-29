import type { Ref } from 'react'
import {
  TEXT_FONT_FAMILY,
  TEXT_LINE_HEIGHT
} from '@/components/browser-pane/annotate/drawing/markup-shape-render'
import { useTranslate } from '@/i18n/use-translate'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { textBoxTop } from './screenshot-text-box'
import type { EditedText } from './use-screenshot-editor'

/** The open text box, placed and styled exactly as its text will be painted. */
export function ScreenshotTextField({
  ref,
  editing,
  color,
  fontSize
}: {
  ref: Ref<HTMLTextAreaElement>
  editing: EditedText
  color: string
  fontSize: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ImeTextarea
      ref={ref}
      defaultValue={editing.text}
      rows={1}
      spellCheck={false}
      aria-label={t('auto.components.browser-pane.markup.textInput', 'Annotation text')}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="absolute min-w-4 cursor-text resize-none overflow-hidden border-0 bg-transparent p-0 whitespace-pre outline outline-offset-4 outline-ring outline-dashed [field-sizing:content]"
      style={{
        left: editing.at.x,
        top: textBoxTop(editing.at.y, fontSize),
        color,
        fontSize,
        fontWeight: 600,
        fontFamily: TEXT_FONT_FAMILY,
        lineHeight: TEXT_LINE_HEIGHT,
        textShadow:
          color === '#ffffff'
            ? '0 0 3px rgb(0 0 0 / 70%)'
            : '0 0 3px rgb(255 255 255 / 90%), 0 0 2px rgb(255 255 255 / 90%)'
      }}
    />
  )
}
