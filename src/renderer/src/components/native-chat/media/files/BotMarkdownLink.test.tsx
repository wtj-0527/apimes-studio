import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { BotMarkdownLink } from './BotMarkdownLink'

const render = (href: string) =>
  renderToStaticMarkup(<BotMarkdownLink href={href}>Report</BotMarkdownLink>)

it.each(['https://example.org/pull/315', 'http://example.org/report'])(
  'allows the absolute web destination %s and exposes it on hover',
  (url) => {
    const html = render(url)
    expect(html).toContain(`href="${url}"`)
    expect(html).toContain(`title="${url}"`)
  }
)

it.each([
  'file:///tmp/report.md',
  '../report.md',
  '//example.org/report',
  'javascript:alert(1)',
  'mailto:a@example.org',
  'https://'
])('does not grant an attachment access to %s', (href) => {
  expect(render(href)).not.toContain('href=')
})
