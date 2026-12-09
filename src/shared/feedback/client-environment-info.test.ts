import { afterEach, beforeEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../branding/mes-fork-mode'
import {
  appendClientEnvironmentFooter,
  formatClientEnvironmentInfo,
  stripClientEnvironmentFooter
} from './client-environment-info'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

const info = { appVersion: '0.0.0-nightly.66', platform: 'linux', osRelease: '6.18', arch: 'x64' }

// Mes: the diagnostics footer of in-app feedback names APIMes Studio, never the upstream product.
it('names APIMes Studio in the version line', () => {
  expect(formatClientEnvironmentInfo({ ...info, shell: '/bin/bash' })).toBe(
    'APIMes Studio: 0.0.0-nightly.66\nOS: linux 6.18 (x64)\nShell: /bin/bash'
  )
})

it('recognizes a footer of either brand, so an older draft is not footed twice', () => {
  const old = 'Pairing fails\n\n---\nOrca: 0.0.0-nightly.60\nOS: linux 6.18 (x64)'
  expect(appendClientEnvironmentFooter({ message: old, info })).toBe(old)
  expect(stripClientEnvironmentFooter(old)).toBe('Pairing fails\n\n')
  const footed = appendClientEnvironmentFooter({ message: 'Pairing fails', info })
  expect(stripClientEnvironmentFooter(footed)).toBe('Pairing fails\n\n')
})
