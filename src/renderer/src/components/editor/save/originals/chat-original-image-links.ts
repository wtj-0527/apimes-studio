import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Handle } from 'mdast-util-from-markdown'
import { filePreviewForPath } from '#shared/file-preview/file-preview-kind'
import { normalizeRuntimePathForComparison } from '#shared/file-access/cross-platform-path'
import { isMarkdownCarouselLanguage } from '#shared/markdown/markdown-carousel'
import { basename, dirname } from '@/lib/path'
import { MARKDOWN_FRONT_MATTER_FORMATS } from '../../markdown/source-scanning/markdown-frontmatter'
import { resolveImageAbsolutePath } from '../../markdown/link-routing/markdown-preview-links'

/** Where the text names an image file on this computer. */
type ImageLink = {
  start: number
  end: number
  path: string
  /** The file sits in the document's own folder. */
  beside: boolean
  /** The link starts from the document's folder, so it breaks when only the document moves. */
  relative: boolean
}

const LEAVES_FOLDER = /(?:\.|%2e){2}/i

type SyntaxNode = {
  type: string
  lang?: string | null
  position?: { start: { offset?: number }; end: { offset?: number } }
  children?: SyntaxNode[]
}

const HTML_IMAGE_SRC = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

/** Finds links by syntax, so code samples and prose that mention a file are left alone. */
function imageLinksIn(text: string, documentPath: string): ImageLink[] {
  const folder = normalizeRuntimePathForComparison(dirname(documentPath))
  const links: ImageLink[] = []
  const add = (url: string, start: number, end: number): void => {
    const path = resolveImageAbsolutePath(url, documentPath)
    if (path && filePreviewForPath(path)?.kind === 'image') {
      const beside = normalizeRuntimePathForComparison(dirname(path)) === folder
      const relative = !/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(url)
      // Out of the folder and back in names the folder itself, which a copy is not in.
      links.push({
        start,
        end,
        path,
        beside,
        relative: relative && !(beside && LEAVES_FOLDER.test(url))
      })
    }
  }
  const scan = (from: number, to: number): void => {
    const source = text.slice(from, to)
    const destination: Handle = function (token) {
      const node = this.stack.at(-1)
      if (node && 'url' in node && typeof node.url === 'string') {
        add(node.url, from + token.start.offset, from + token.end.offset)
      }
    }
    const parser = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkFrontmatter, MARKDOWN_FRONT_MATTER_FORMATS)
      .use(function () {
        ;(this.data().fromMarkdownExtensions ??= []).push({
          exit: { resourceDestination: destination, definitionDestination: destination }
        })
      })
    const visit = (node: SyntaxNode): void => {
      const start = from + (node.position?.start.offset ?? 0)
      const end = from + (node.position?.end.offset ?? 0)
      if (node.type === 'html') {
        for (const match of text.slice(start, end).matchAll(HTML_IMAGE_SRC)) {
          const src = match[1] ?? match[2]
          const srcEnd = start + match.index + match[0].length - 1
          add(src.replaceAll('&amp;', '&'), srcEnd - src.length, srcEnd)
        }
      } else if (node.type === 'code' && isMarkdownCarouselLanguage(node.lang)) {
        const [open, close] = [text.indexOf('\n', start), text.lastIndexOf('\n', end - 1)]
        if (open !== -1 && open < close) {
          scan(open + 1, close)
        }
      }
      node.children?.forEach(visit)
    }
    visit(parser.parse(source))
  }
  if (filePreviewMentioned(text)) {
    scan(0, text.length)
  }
  return links.sort((a, b) => a.start - b.start)
}

/** Most documents have no local image, so they skip the parse. */
function filePreviewMentioned(text: string): boolean {
  return /\]\(|\]:|<img\b/i.test(text)
}

/** The image files `documentPath` shows: those in its folder, and others a copy elsewhere loses. */
export function imagesOfDocument(
  text: string,
  documentPath: string
): { beside: string[]; elsewhere: string[] } {
  const links = imageLinksIn(text, documentPath)
  const paths = (kept: ImageLink[]): string[] => [...new Set(kept.map(({ path }) => path))]
  return {
    beside: paths(links.filter(({ beside }) => beside)),
    elsewhere: paths(links.filter(({ beside, relative }) => !beside && relative))
  }
}

/** The text for a copy whose images got `names`; every link that already works stays as written. */
export function withCopiedImageNames(
  text: string,
  documentPath: string,
  names: Readonly<Record<string, string>>
): string {
  let result = ''
  let from = 0
  for (const { start, end, path, relative } of imageLinksIn(text, documentPath)) {
    const name = names[path]
    if (name !== undefined && (!relative || name !== basename(path))) {
      result += text.slice(from, start) + encodeURIComponent(name)
      from = end
    }
  }
  return result + text.slice(from)
}
