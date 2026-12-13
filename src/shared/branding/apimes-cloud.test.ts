import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { resolveArtifactCloudApiUrl } from '../../main/artifacts/artifact-cloud-config'
import {
  getOrcaCloudAuthConfig,
  getOrcaPushGatewayUrl
} from '../../main/orca-profiles/cloud-auth/profile-cloud-auth-config'
import { apimesCloud } from './apimes-cloud'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'

describe('APIMes Studio cloud in a packaged build', () => {
  beforeEach(() => {
    setApimesUpstreamTestMode(false)
    installFakeAppEnvironment({ isPackaged: () => true })
  })
  afterEach(() => {
    setApimesUpstreamTestMode(true)
    installFakeAppEnvironment()
  })

  it('never falls back to Orca-hosted endpoints', () => {
    for (const value of Object.values(apimesCloud())) {
      if (value === null || !value.startsWith('https://')) {
        continue
      }
      expect(new URL(value).hostname).toMatch(/(^|\.)apimes\.com$/)
    }
  })

  it('signs in to the APIMes account instead of login.onorca.dev', () => {
    expect(getOrcaCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://cloud.apimes.com',
        clientId: 'apimes-studio',
        sessionEndpoint: 'https://cloud.apimes.com/v1/desktop/auth/session',
        relayTokenEndpoint: 'https://cloud.apimes.com/v1/desktop/auth/relay-token',
        relayDirectorUrl: 'https://relay.apimes.com'
      }
    })
  })

  it('pushes through APIMes instead of push.onorca.dev', () => {
    expect(getOrcaPushGatewayUrl({})).toBe('https://push.apimes.com')
  })

  it('shares through APIMes instead of share.onorca.dev', () => {
    expect(resolveArtifactCloudApiUrl(undefined, {}, true)).toBe('https://share.apimes.com')
    expect(() => resolveArtifactCloudApiUrl('https://share.onorca.dev', {}, true)).toThrow(
      'apimes.com'
    )
  })

  it('still honors explicitly configured self-hosted endpoints', () => {
    expect(
      getOrcaCloudAuthConfig({
        APIMES_STUDIO_CLOUD_API_URL: 'https://login.example.com',
        APIMES_STUDIO_CLOUD_CLIENT_ID: 'apimes-desktop'
      })
    ).toMatchObject({ configured: true, config: { apiBaseUrl: 'https://login.example.com' } })
    expect(
      getOrcaPushGatewayUrl({ APIMES_STUDIO_PUSH_GATEWAY_URL: 'https://push.example.com' })
    ).toBe('https://push.example.com')
  })
})

describe('upstream test mode', () => {
  it('serves upstream endpoints so upstream suites keep their assertions', () => {
    setApimesUpstreamTestMode(true)
    expect(apimesCloud().accountApiBaseUrl).toBe('https://login.onorca.dev')
  })
})
