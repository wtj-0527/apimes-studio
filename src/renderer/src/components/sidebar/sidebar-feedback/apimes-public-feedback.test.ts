import { expect, it } from 'vitest'
import { publicEnvironment, publicIssue } from './apimes-public-feedback'

const info = {
  appVersion: '1.2.3',
  platform: 'linux',
  osRelease: '6.8',
  arch: 'x64',
  shell: '/home/alice/bin/bash',
  email: 'alice@example.com',
  logs: 'secret'
}

it('only carries public version fields into the selected issue form', () => {
  const env = publicEnvironment(info)
  expect(env).toEqual({ version: '1.2.3', os: 'Linux 6.8' })
  const issue = publicIssue('bug', 'a&b #1', env)
  expect(Object.fromEntries(new URL(issue.url).searchParams)).toEqual({
    template: 'bug.yml',
    description: 'a&b #1\n\nOS: Linux 6.8',
    version: '1.2.3'
  })
})

it('keeps every character when the encoded URL would overflow', () => {
  const text = `${'建议🙂'.repeat(200)}\nend`
  expect(publicIssue('feature', text, publicEnvironment(info))).toEqual({
    url: 'https://github.com/wtj-0527/apimes-studio-feedback/issues/new?template=feature.yml',
    clipboard: `${text}\n\nOS: Linux 6.8\nAPIMes Studio: 1.2.3`
  })
})
