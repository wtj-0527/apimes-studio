import { expect, it } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { collapsePetAttachments } from './pet-reply-attachments'

it('collapses adjacent attachment placeholders across paragraphs but keeps prose, links and code', () => {
  const parser = unified().use(remarkParse).use(remarkRehype).use(collapsePetAttachments)
  const source =
    '![a](a) ![b](b)\n\n[file](local)\n\n[web](https://example.org) ![c](c) and `![d](d)`'
  const tree = parser.runSync(parser.parse(source))
  const tags = tree.children
    .flatMap((node) =>
      node.type === 'element'
        ? node.children.map((child) => (child.type === 'element' ? child.tagName : ''))
        : []
    )
    .filter(Boolean)
  expect(tags).toEqual(['img', 'a', 'img', 'code'])
})
