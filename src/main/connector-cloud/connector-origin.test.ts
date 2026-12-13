import { afterEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { DEFAULT_CONNECTOR_ORIGIN, resolveConnectorOrigin } from './connector-origin'

afterEach(() => setApimesUpstreamTestMode(true))

// APIMes: APIMes hosts no connector, and the connector would receive the APIMes cloud session.
it('has no connector origin in APIMes Studio, so no connector client starts', () => {
  setApimesUpstreamTestMode(false)
  expect(resolveConnectorOrigin({}, true)).toBeNull()
  // A developer override still works in unpackaged runs.
  expect(
    resolveConnectorOrigin({ APIMES_STUDIO_CONNECTOR_URL: 'http://localhost:8787' }, false)
  ).toBe('http://localhost:8787')
})

it('keeps the upstream default in upstream mode', () => {
  setApimesUpstreamTestMode(true)
  expect(resolveConnectorOrigin({}, true)).toBe(DEFAULT_CONNECTOR_ORIGIN)
})
