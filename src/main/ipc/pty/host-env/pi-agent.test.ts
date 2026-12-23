import { describe, expect, it } from 'vitest'
import { getInheritedAgentSessionStampEnvKeysToDelete } from './pi-agent'

const EXPECTED_HOST_CREDENTIAL_KEYS = [
  'APIMES_STUDIO_AZURE_DEVOPS_TOKEN',
  'APIMES_STUDIO_AZURE_DEVOPS_PAT',
  'APIMES_STUDIO_AZURE_DEVOPS_ACCESS_TOKEN',
  'APIMES_STUDIO_GITEA_TOKEN',
  'APIMES_STUDIO_BITBUCKET_ACCESS_TOKEN',
  'APIMES_STUDIO_BITBUCKET_API_TOKEN'
] as const

describe('getInheritedAgentSessionStampEnvKeysToDelete', () => {
  it('includes all Orca host credential keys unless overridden in spawnEnv', () => {
    const defaultDeletions = getInheritedAgentSessionStampEnvKeysToDelete(undefined)
    for (const key of EXPECTED_HOST_CREDENTIAL_KEYS) {
      expect(defaultDeletions).toContain(key)
    }

    const withOverride = getInheritedAgentSessionStampEnvKeysToDelete({
      APIMES_STUDIO_AZURE_DEVOPS_TOKEN: 'explicit-value'
    })
    expect(withOverride).not.toContain('APIMES_STUDIO_AZURE_DEVOPS_TOKEN')
    expect(withOverride).toContain('APIMES_STUDIO_AZURE_DEVOPS_PAT')
    expect(withOverride).toContain('APIMES_STUDIO_GITEA_TOKEN')
  })
})
