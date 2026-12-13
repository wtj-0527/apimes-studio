import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../branding/apimes-fork-mode'
import {
  appendClientEnvironmentFooter,
  formatClientEnvironmentInfo,
  stripClientEnvironmentFooter
} from './client-environment-info'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const info = { appVersion: '0.0.0-nightly.66', platform: 'linux', osRelease: '6.18', arch: 'x64' }

// APIMes: the diagnostics footer of in-app feedback names APIMes Studio, never the upstream product.
it('names APIMes Studio in the version line', () => {
  expect(formatClientEnvironmentInfo({ ...info, shell: '/bin/bash' })).toBe(
    'APIMes Studio: 0.0.0-nightly.66\nOS: linux 6.18 (x64)\nShell: /bin/bash'
  )
})

it('recognizes its own footer, so a draft is not footed twice', () => {
  const footed = appendClientEnvironmentFooter({ message: 'Pairing fails', info })
  expect(stripClientEnvironmentFooter(footed)).toBe('Pairing fails\n\n')
})
