import { describe, expect, it } from 'vitest'
import { resolveArtifactCloudApiUrl } from './artifact-cloud-config'

describe('resolveArtifactCloudApiUrl in Mes', () => {
  it('reports sharing as unavailable instead of defaulting to Orca hosting', () => {
    expect(() => resolveArtifactCloudApiUrl(undefined, {}, true)).toThrow(
      'Sharing is not available in this Mes build.'
    )
  })

  it('still honors an explicit loopback override for development', () => {
    expect(resolveArtifactCloudApiUrl('http://127.0.0.1:8788', {}, false)).toBe(
      'http://127.0.0.1:8788'
    )
  })
})
