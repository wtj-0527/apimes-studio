import { expect, it } from 'vitest'
import { classifyPrJobs } from '../../workflow/source-routing/pr-code-change-scope.mjs'
import { planChangedChecks } from './check-changed-selection.mjs'

// A cloud-only change once skipped every ratchet, so main failed the size cap for all later PRs.
it('runs the ratchets that read cloud/ for a cloud-only change', () => {
  const files = ['cloud/apps/relay/src/relay-server.ts']

  expect(classifyPrJobs(files)).toMatchObject({
    ratchets: true,
    should_run: false,
    static_analysis: false
  })
  const { checks } = planChangedChecks(files, { scriptsDir: 'config/scripts' })
  expect(checks.map(({ name }) => name)).toEqual([
    'cloud-file-size-ratchet',
    'compat-tag-ratchet',
    'vague-module-name-ratchet'
  ])
})
