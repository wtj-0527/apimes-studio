import { expect, it } from 'vitest'
import { createPendingProviderSnapshot } from '../composition/status-bar-provider-visibility'
import { usageBesideApimes } from './apimes-beside-provider-usage'

const row = (providers: Parameters<typeof createPendingProviderSnapshot>[0][]) => ({
  rosterProviders: providers.map(createPendingProviderSnapshot),
  hasVisibleUsageMeters: providers.length > 0,
  isEmptyUsageState: true,
  showEmptyUsageCta: true,
  other: 'kept'
})

it('keeps the providers the APIMes plans do not cover, such as a DeepSeek balance', () => {
  const beside = usageBesideApimes(row(['claude', 'codex', 'deepseek', 'minimax']))
  expect(beside?.rosterProviders.map((p) => p.provider)).toEqual(['deepseek', 'minimax'])
  expect(beside).toMatchObject({
    hasVisibleUsageMeters: true,
    isEmptyUsageState: false,
    showEmptyUsageCta: false,
    other: 'kept'
  })
})

it('shows nothing beside the plans when only APIMes-run agents have usage', () => {
  expect(usageBesideApimes(row(['claude', 'codex']))).toBeNull()
  expect(usageBesideApimes(row([]))).toBeNull()
})
