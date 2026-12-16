import { afterEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { DEFAULT_CONNECTOR_ORIGIN, resolveConnectorOrigin } from './connector-origin'

afterEach(() => setApimesUpstreamTestMode(true))

// APIMes: the cloud session may only ever go to APIMes' own connector, never another vendor's.
it('defaults to the APIMes connector in APIMes Studio', () => {
  setApimesUpstreamTestMode(false)
  expect(resolveConnectorOrigin({}, true)).toBe('https://connector.apimes.com')
  // A developer override still works in unpackaged runs.
  expect(
    resolveConnectorOrigin({ APIMES_STUDIO_CONNECTOR_URL: 'http://localhost:8787' }, false)
  ).toBe('http://localhost:8787')
})

it('keeps the upstream default in upstream mode', () => {
  setApimesUpstreamTestMode(true)
  expect(resolveConnectorOrigin({}, true)).toBe(DEFAULT_CONNECTOR_ORIGIN)
})
