import { expect, it } from 'vitest'
import { createPendingProviderSnapshot } from '../composition/status-bar-provider-visibility'
import { usageBesideApimes } from './apimes-beside-provider-usage'

type Provider = Parameters<typeof createPendingProviderSnapshot>[0]

function usage(
  providers: Provider[],
  {
    pickedHostId = null,
    usageMenuOpen = false
  }: { pickedHostId?: 'ssh:lab' | null; usageMenuOpen?: boolean } = {}
) {
  const snapshots = providers.map(createPendingProviderSnapshot)
  return {
    answeredUsageProviders: snapshots,
    expectedUsageProviders: providers,
    pendingUsageProviders: providers,
    rosterProviders: snapshots,
    usageMenuOpen,
    usageMachine: { pickedHostId }
  }
}

it('is hidden when the APIMes plans cover all the usage', () => {
  expect(usageBesideApimes(usage(['claude', 'codex']))).toBeNull()
  expect(usageBesideApimes(usage([]))).toBeNull()
})

it('keeps what the plans do not cover, such as a DeepSeek balance', () => {
  const beside = usageBesideApimes(usage(['claude', 'codex', 'deepseek', 'minimax']))
  expect(beside?.answeredUsageProviders.map((p) => p.provider)).toEqual(['deepseek', 'minimax'])
  expect(beside?.rosterProviders.map((p) => p.provider)).toEqual(['deepseek', 'minimax'])
  expect(beside?.expectedUsageProviders).toEqual(['deepseek', 'minimax'])
  expect(beside?.pendingUsageProviders).toEqual(['deepseek', 'minimax'])
})

it('stays while another machine is picked, so it can be switched back, and hides again after', () => {
  const picked = usageBesideApimes(usage(['claude', 'codex'], { pickedHostId: 'ssh:lab' }))
  expect(picked?.usageMachine.pickedHostId).toBe('ssh:lab')
  expect(picked?.answeredUsageProviders).toEqual([])
  expect(usageBesideApimes(usage(['claude'], { usageMenuOpen: true }))).not.toBeNull()
  expect(usageBesideApimes(usage(['claude', 'codex']))).toBeNull()
})
