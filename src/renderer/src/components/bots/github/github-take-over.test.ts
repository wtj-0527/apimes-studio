import { expect, it } from 'vitest'
import { takeOverAutomations } from './github-take-over'

type Trigger = { source: string; event: string; in?: string[]; subject?: string }
const row = (id: string, on: Trigger[], once?: object) => ({
  automation: { id, on, ...(once ? { once } : {}) }
})

it('unticking a box only ever reaches automations of that one plain GitHub event', () => {
  const rows = [
    row('plain', [{ source: 'github', event: 'ci_failed' }]),
    row('one-repo', [{ source: 'github', event: 'ci_failed', in: ['github:1:2'] }]),
    row('one-pr', [{ source: 'github', event: 'ci_failed', subject: 'o/r#1' }]),
    row('two-events', [
      { source: 'github', event: 'ci_failed' },
      { source: 'github', event: 'review' }
    ]),
    row('slack', [{ source: 'slack', event: 'ci_failed' }]),
    row('wait', [{ source: 'github', event: 'ci_failed' }], { deadline: 1 }),
    row('other-event', [{ source: 'github', event: 'review' }])
  ]
  expect(takeOverAutomations(rows, 'ci_failed').map((r) => r.automation.id)).toEqual(['plain'])
})
