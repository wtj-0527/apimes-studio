import { expect, it } from 'vitest'
import { publicIssue } from './apimes-public-feedback'

it.each(['feature', 'bug', 'question'])('prefills only public fields on %s', (template) => {
  const info = {
    version: '0.0.4+beta & #1',
    os: '测试 Linux / 24.04 (x64)',
    shell: '/private',
    feedback: 'secret'
  }
  const url = new URL(publicIssue(template, info))
  expect(url.origin + url.pathname).toBe(
    'https://github.com/wtj-0527/apimes-studio-feedback/issues/new'
  )
  expect(Object.fromEntries(url.searchParams)).toEqual({
    template: `${template}.yml`,
    version: '0.0.4+beta & #1',
    'os-version': '测试 Linux / 24.04 (x64)'
  })
})
