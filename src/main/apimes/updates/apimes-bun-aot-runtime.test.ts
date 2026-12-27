import { afterEach, describe, expect, it, vi } from 'vitest'

const forkMode = vi.hoisted(() => ({ active: true }))
vi.mock('../../../shared/branding/apimes-fork-mode', () => ({
  isApimesForkActive: () => forkMode.active
}))

import { apimesBunAotRuntimeUrl, apimesBunAotTargetPublished } from './apimes-bun-aot-runtime'
import {
  bunAotRuntimeDownloadUrl,
  resolveBunAotTarget
} from '../../bun-runtime/bun-aot-runtime-download'

afterEach(() => {
  forkMode.active = true
})

describe('APIMes Bun AOT runtime', () => {
  it('downloads from the version folder of its channel', () => {
    expect(bunAotRuntimeDownloadUrl('0.0.2-nightly.181', 'darwin', 'arm64')).toBe(
      'https://download.apimes.com/desktop/nightly/0.0.2-nightly.181/runtime/apimes-studio-runtime-darwin-arm64'
    )
    expect(bunAotRuntimeDownloadUrl('v0.0.1', 'win32', 'x64')).toBe(
      'https://download.apimes.com/desktop/stable/0.0.1/runtime/apimes-studio-runtime-win32-x64.exe'
    )
  })

  it('offers only the targets the release workflow builds', () => {
    expect(resolveBunAotTarget('darwin', 'arm64', '23.6.0')).toEqual({
      platform: 'darwin',
      arch: 'arm64'
    })
    expect(resolveBunAotTarget('darwin', 'arm64', '23.5.0')).toBeNull()
    expect(resolveBunAotTarget('linux', 'x64')).toEqual({ platform: 'linux', arch: 'x64' })
    expect(resolveBunAotTarget('darwin', 'x64', '23.6.0')).toBeNull()
    expect(resolveBunAotTarget('win32', 'arm64')).toBeNull()
  })

  it('leaves upstream on its own releases', () => {
    forkMode.active = false
    expect(apimesBunAotRuntimeUrl('1.2.3', 'darwin', 'arm64')).toBeNull()
    expect(apimesBunAotTargetPublished('darwin', 'x64')).toBe(true)
  })
})
