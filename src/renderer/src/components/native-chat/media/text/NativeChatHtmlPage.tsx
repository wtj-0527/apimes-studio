import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatHtmlPreview } from '../../markdown/code/NativeChatHtmlPreview'

const LEFT_OUT =
  /<script\b|<link\b|@import\b|\bsrc\s*=\s*["']?(?!["']?data:)[^\s"'>]|url\(\s*["']?(?!["']?(?:data:|#))[^\s"')]/i

/** A chat's HTML file drawn as a page, filling its pane. */
export function NativeChatHtmlPage({ html }: { html: string }): React.JSX.Element {
  const t = useTranslate()
  const leavesOut = useMemo(() => LEFT_OUT.test(html), [html])
  return (
    <div className="flex h-full min-h-0 flex-col">
      {leavesOut ? (
        <p className="shrink-0 border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
          {t(
            'components.native-chat.htmlPreviewLimits',
            'This preview doesn’t run scripts or load images and files from outside the page.'
          )}
        </p>
      ) : null}
      <NativeChatHtmlPreview code={html} className="min-h-0 flex-1" />
    </div>
  )
}
