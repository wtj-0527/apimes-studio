import { expect, it } from 'vitest'
import { getStatusBarToggles } from './appearance-status-bar-search'
import { getStatusBarEntries } from './appearance-search'
import { getTokenUsageStatusBarToggles } from './appearance-status-bar-token-usage-search'
import { getPlanUsageStatusBarToggles } from './appearance-status-bar-plan-usage-search'

it('excludes vendor account usage from both APIMes settings catalogs', () => {
  const toggles = getStatusBarToggles()
  expect(toggles.map(({ id }) => id)).toEqual(['ssh', 'resource-usage', 'ports', 'git-blame'])
  const titles = new Set(getStatusBarEntries().map(({ title }) => title))
  for (const toggle of [...getTokenUsageStatusBarToggles(), ...getPlanUsageStatusBarToggles()]) {
    expect(titles.has(toggle.title)).toBe(false)
  }
  for (const toggle of toggles) {
    expect(titles.has(toggle.title)).toBe(true)
  }
})
