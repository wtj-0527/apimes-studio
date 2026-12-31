import type { ListItem, Root, RootContent } from 'mdast'
import { expect, it } from 'vitest'
import { parseMobileMarkdownTree } from '../../components/markdown/parsing/mobile-markdown-tree'
import { withFrontMatterAsCode } from './mobile-markdown-front-matter'
import { markdownTaskMarks, withTaskToggled } from './mobile-markdown-task-marks'

function tasks(node: Root | RootContent): ListItem[] {
  const own = node.type === 'listItem' && node.checked != null ? [node] : []
  return 'children' in node ? [...own, ...node.children.flatMap(tasks)] : own
}

// A tap that lands on another line would rewrite words nobody touched.
it('changes only the tapped task, wherever it sits in the file', () => {
  const file = [
    '\uFEFF---',
    'title: list',
    '---',
    '',
    '- [ ] same',
    '- [ ] same',
    '```',
    '- [ ] code',
    '```',
    '> 1. [x] quoted',
    '- - [ ] nested',
    '',
    '<div>',
    '- [ ] html',
    '</div>',
    '',
    '- [ ] last',
    ''
  ].join('\r\n')
  const marks = markdownTaskMarks(file)
  const drawn = tasks(parseMobileMarkdownTree(withFrontMatterAsCode(file).trim(), false))
  const toggled = drawn.flatMap((item) => {
    const mark = marks.get(item.position?.start.line ?? -1)
    if (mark === undefined) {
      return []
    }
    const next = withTaskToggled(file, mark).split('\r\n')
    return file
      .split('\r\n')
      .flatMap((line, at) => (line === next[at] ? [] : [`${at}: ${next[at]}`]))
  })
  expect(toggled).toEqual([
    '4: - [x] same',
    '5: - [x] same',
    '9: > 1. [ ] quoted',
    '10: - - [x] nested',
    '16: - [x] last'
  ])
})
