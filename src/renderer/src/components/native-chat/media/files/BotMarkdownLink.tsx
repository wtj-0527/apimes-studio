import type { ReactNode } from 'react'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'

export function BotMarkdownLink({
  href,
  children
}: {
  href?: string
  children?: ReactNode
}): React.JSX.Element {
  const onLinkClick = useNativeChatLinkClick()
  if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) {
    return <span>{children}</span>
  }
  const url = new URL(href).href
  return (
    <a
      href={url}
      title={url}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        event.stopPropagation()
        onLinkClick?.(event, url)
      }}
    >
      {children}
    </a>
  )
}
