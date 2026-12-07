import { expect, it } from 'vitest'
import { missingCliAsUnavailable, signedOutAsUnavailable } from './acp-listing-signed-out'
import { OPENCODE_ACP_DIALECT } from '../acp-dialects/opencode-dialect'
import { AgentModelCatalogProbeError } from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { AgentModelCatalogUnavailableError } from '../../native-chat/agent-model-catalog/agent-model-catalog-unavailable'

it('reports a listing whose spawn found no CLI as cliMissing, so the chat offers Install', () => {
  const missing = new AgentModelCatalogProbeError(
    'mimo could not start: spawn mimo ENOENT',
    'spawn',
    true
  )
  let thrown: unknown
  try {
    missingCliAsUnavailable(missing)
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(AgentModelCatalogUnavailableError)
  expect(thrown instanceof AgentModelCatalogUnavailableError && thrown.unavailable).toEqual({
    reason: 'cliMissing'
  })
})

it('leaves other failures to the caller', () => {
  expect(() =>
    missingCliAsUnavailable(new AgentModelCatalogProbeError('mimo exited', 'spawn', false))
  ).not.toThrow()
  expect(() => missingCliAsUnavailable(new Error('boom'))).not.toThrow()
})

it('the listing failure handler reports the missing CLI before its sign-in check', () => {
  const handler = signedOutAsUnavailable(OPENCODE_ACP_DIALECT)
  const missing = new AgentModelCatalogProbeError('kilo could not start', 'spawn', true)
  expect(() => handler(missing)).toThrow(AgentModelCatalogUnavailableError)
  const plain = new Error('boom')
  expect(() => handler(plain)).toThrow(plain)
})
