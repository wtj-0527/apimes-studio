import { collapsePetAttachments } from './pet-reply-attachments'
import { memo } from 'react'
import type { PetChatBridge } from '../../../../shared/pets/pet-chat'
import Markdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import { commentMarkdownSanitizeSchema } from '../../../../shared/markdown/comment-markdown-sanitize-schema'
import {
  commentMarkdownRemarkPlugins,
  doubleTildeStrikethrough
} from '../../../../shared/markdown/comment-markdown-remark-plugins'

export const PetReply = memo(function PetReply({
  text,
  paneKey,
  bridge,
  image,
  file
}: {
  text: string
  paneKey: string
  bridge: PetChatBridge
  image: string
  file: string
}) {
  const open = () => bridge.action('open', paneKey)
  return (
    <div className="native-chat-markdown space-y-2.5 text-sm wrap-anywhere [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-chat-code [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_th]:border [&_td]:border [&_td]:p-1.5 [&_th]:p-1.5 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold">
      <Markdown
        remarkPlugins={[...commentMarkdownRemarkPlugins, doubleTildeStrikethrough]}
        rehypePlugins={[[rehypeSanitize, commentMarkdownSanitizeSchema], collapsePetAttachments]}
        components={{
          table: ({ children }) => (
            <div className="scrollbar-sleek overflow-x-auto">
              <table className="min-w-full whitespace-nowrap">{children}</table>
            </div>
          ),
          pre: ({ children }) => (
            <pre className="scrollbar-sleek overflow-x-auto rounded-md bg-muted p-2.5">
              {children}
            </pre>
          ),
          img: () => (
            <button className="cursor-pointer underline" onClick={open}>
              {image}
            </button>
          ),
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a
                href={href}
                className="underline"
                onClick={(e) => {
                  e.preventDefault()
                  bridge.action('link', href)
                }}
              >
                {children}
              </a>
            ) : (
              <button className="cursor-pointer underline" onClick={open}>
                {file}
              </button>
            )
        }}
      >
        {text
          .replace(/<img\b[^>]*>/gi, '![](image)')
          .replace(
            /<(?:tool_call|file|attachment)\b[^>]*>[\s\S]*?(?:<\/(?:tool_call|file|attachment)>|$)/gi,
            '[](file)'
          )}
      </Markdown>
    </div>
  )
})
