import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronFixture } from '../electron-fixtures/electron-fixture-run'

// Bundling the fixture and launching Electron on CI can take longer than the default test timeout.
it('scopes the Channels login identity to the exact desktop host across tab navigations', async () => {
  const result = await runElectronFixture(
    join(import.meta.dirname, 'testing/channels-identity-fixture.ts')
  )
  expect(result.code, result.stderr).toBe(0)
  expect(result.output).toEqual({
    initial: false,
    refreshed: false,
    subdomain: true,
    lookalike: true,
    left: true,
    otherTab: false,
    mobile: 'mobile'
  })
}, 60_000)
