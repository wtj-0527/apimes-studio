import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useWebviewDragPassthroughActive } from '@/components/browser-pane/host-guest/drag/use-webview-drag-passthrough-active'
import {
  buildNativeChatPageHost,
  pageUsesOutsideFiles
} from '#shared/native-chat/visuals/native-chat-page-document'

/** A chat's HTML file run as a page, filling its pane. Its scripts stop once it is hidden. */
export function NativeChatHtmlPage({
  html,
  isVisible = true
}: {
  html: string
  isVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('components.native-chat.htmlPreview', 'HTML preview')
  const srcDoc = useMemo(() => buildNativeChatPageHost(html, title), [html, title])
  const leavesOut = useMemo(
    () => pageUsesOutsideFiles(new DOMParser().parseFromString(html, 'text/html')),
    [html]
  )
  // Why: a frame takes the pointer stream, so a tab dragged over it could not drop here.
  const dragPassthrough = useWebviewDragPassthroughActive()
  return (
    <div className="flex h-full min-h-0 flex-col">
      {leavesOut ? (
        <p className="shrink-0 border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
          {t(
            'components.native-chat.htmlPreviewLimits',
            'This preview doesn’t load images or files from outside the page.'
          )}
        </p>
      ) : null}
      {isVisible ? (
        <iframe
          title={title}
          // SECURITY: never add allow-same-origin; the page is untrusted and nothing it posts is read.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          className="block min-h-0 w-full flex-1 border-0 bg-white"
          // Why: a page is drawn as authored, on a white ground, whatever the app's theme.
          style={{ colorScheme: 'light', pointerEvents: dragPassthrough ? 'none' : undefined }}
        />
      ) : null}
    </div>
  )
}
