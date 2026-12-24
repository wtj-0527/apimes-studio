// apimes-rename: keep plugin CLI protocol
import { expect, it } from 'vitest'
import { pluginArguments, pluginJson } from './apimes-plugin-protocol'

it('round trips worker and mail selectors without editing message text', () => {
  const result = JSON.parse(
    pluginJson(
      JSON.stringify({
        terminal: 'apimes_session_id:123',
        from_handle: 'apimes:system',
        path: '/home/a/.apimes-studio/bots/b',
        body: 'apimes_session_id:123'
      })
    )
  )
  expect(result).toEqual({
    terminal: 'orca_session_id:123',
    from_handle: 'orca:system',
    path: '/home/a/.orca/bots/b',
    body: 'apimes_session_id:123'
  })
  expect(
    pluginArguments([
      'orchestration',
      'send',
      '--from',
      result.from_handle,
      `--to=${result.terminal}`,
      '--body',
      result.terminal
    ])
  ).toEqual([
    'orchestration',
    'send',
    '--from',
    'apimes:system',
    '--to=apimes_session_id:123',
    '--body',
    'orca_session_id:123'
  ])
  expect(pluginArguments(['agent', 'read', result.terminal])).toEqual([
    'agent',
    'read',
    'apimes_session_id:123'
  ])
  expect(pluginArguments(['worktree', 'activate', '--worktree', result.path])).toEqual([
    'worktree',
    'activate',
    '--worktree',
    '/home/a/.apimes-studio/bots/b'
  ])
})
