import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../branding/apimes-fork-mode'
import { apimesOpensExternalUrl } from '../branding/apimes-links'
import { getReleaseNotesUrlForVersion } from '../updater/release-channel'
import {
  APIMES_STUDIO_RELEASE_NOTES_URL,
  apimesStudioReleaseNotesUrl
} from './apimes-studio-downloads'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes Studio release notes links', () => {
  it('opens the section of a stable version on the APIMes site', () => {
    expect(apimesStudioReleaseNotesUrl('0.0.1')).toBe(
      'https://www.apimes.com/studio/changelog#v0.0.1'
    )
    expect(apimesStudioReleaseNotesUrl('v1.2.3')).toBe(
      'https://www.apimes.com/studio/changelog#v1.2.3'
    )
  })

  it('opens the whole page for nightly and unknown versions', () => {
    expect(apimesStudioReleaseNotesUrl('0.0.0-nightly.150')).toBe(APIMES_STUDIO_RELEASE_NOTES_URL)
    expect(apimesStudioReleaseNotesUrl(null)).toBe(APIMES_STUDIO_RELEASE_NOTES_URL)
  })

  it('replaces the Orca GitHub release links in the update card, and the app opens them', () => {
    const url = getReleaseNotesUrlForVersion('0.0.1')
    expect(url).toBe('https://www.apimes.com/studio/changelog#v0.0.1')
    expect(apimesOpensExternalUrl(url)).toBe(true)
  })
})
