import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../branding/apimes-fork-mode'
import { satisfiesOrcaEngineRange } from '../plugins/manifest/plugin-manifest-engine-range'
import {
  PLUGIN_SCHEMA_NEWEST_SINCE,
  pluginHostVersion
} from '../plugins/installation/plugin-host-version'
import { APIMES_UPSTREAM_BASELINE_VERSION } from './apimes-upstream-baseline'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('plugin host version in APIMes Studio', () => {
  it('gates plugins on the upstream code Studio carries, never on Studio’s own version', () => {
    const host = pluginHostVersion('0.0.2')
    for (const studio of ['0.0.3-nightly.12', '1.5.0', '2.0.0']) {
      expect(pluginHostVersion(studio)).toBe(host)
    }
    expect(satisfiesOrcaEngineRange(host, `>=${APIMES_UPSTREAM_BASELINE_VERSION}`)).toBe(true)
    expect(satisfiesOrcaEngineRange(host, `>=${PLUGIN_SCHEMA_NEWEST_SINCE}`)).toBe(true)
  })
})
