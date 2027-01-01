import { useId, useMemo } from 'react'
import DOMPurify from 'dompurify'
import { useTranslate } from '@/i18n/use-translate'
import { useWebviewDragPassthroughActive } from '@/components/browser-pane/host-guest/drag/use-webview-drag-passthrough-active'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/class-names'
import { INERT_HTML_FRAME_HEAD } from '@/lib/inert-html-frame-head'

// Without its own base, `#section` names a place in the app's page instead of this one.
const PAGE_HEAD = `${INERT_HTML_FRAME_HEAD}<base href="about:srcdoc">`

function inertPageDocument(code: string): string {
  const page = DOMPurify.sanitize(code, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true }
  })
  if (!page) {
    return PAGE_HEAD
  }
  // Links within the page scroll it; every other link stays a popup, which the sandbox refuses.
  page
    .querySelectorAll('a[href^="#"], area[href^="#"]')
    .forEach((link) => link.setAttribute('target', '_self'))
  return PAGE_HEAD + page.outerHTML
}

/** A full HTML page from a chat, rendered inert: no scripts, opaque origin, no network. */
export function NativeChatHtmlPreview({
  code,
  className = 'h-50 border-t border-chat-code-border'
}: {
  code: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const srcDoc = useMemo(() => inertPageDocument(code), [code])
  // Why: a frame takes the pointer stream, so a tab dragged over it could not drop here.
  const dragPassthrough = useWebviewDragPassthroughActive()
  return (
    <iframe
      title={t('components.native-chat.htmlPreview', 'HTML preview')}
      // SECURITY: never add allow-same-origin or allow-scripts; agent-written HTML is untrusted.
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      className={cn('block w-full border-0 bg-white', className)}
      // Why: pages are authored for a white ground; a dark color-scheme would paint the canvas dark.
      style={{ colorScheme: 'light', pointerEvents: dragPassthrough ? 'none' : undefined }}
    />
  )
}

export function NativeChatHtmlViewToggle({
  previewing,
  previewAvailable,
  onChange
}: {
  previewing: boolean
  previewAvailable: boolean
  onChange: (previewing: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const unavailableReasonId = useId()
  const describedBy = previewAvailable ? undefined : unavailableReasonId
  return (
    <ToggleGroup
      type="single"
      variant="segmented-pill"
      spacing={0.5}
      value={previewing ? 'preview' : 'code'}
      // Radix clears the value when the pressed item is pressed again; keep one view selected.
      onValueChange={(value) => value && onChange(value === 'preview')}
      aria-label={t('components.native-chat.htmlView', 'HTML view')}
      aria-describedby={describedBy}
    >
      <ToggleGroupItem value="code">
        {t('components.native-chat.htmlViewCode', 'Code')}
      </ToggleGroupItem>
      <ToggleGroupItem value="preview" disabled={!previewAvailable} aria-describedby={describedBy}>
        {t('components.native-chat.htmlViewPreview', 'Preview')}
      </ToggleGroupItem>
      {!previewAvailable ? (
        <span id={unavailableReasonId} className="sr-only">
          {t(
            'components.native-chat.htmlViewPreviewWaiting',
            'Preview is available when this code block finishes.'
          )}
        </span>
      ) : null}
    </ToggleGroup>
  )
}
