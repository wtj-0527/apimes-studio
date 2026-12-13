import { afterEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../branding/mes-fork-mode'
import { APIMES_STUDIO_DOWNLOAD_PAGE_URL, apimesManualDownloadUrl } from './apimes-studio-downloads'

describe('apimesManualDownloadUrl', () => {
  afterEach(() => setMesUpstreamTestMode(true))

  it('sends the manual download to the home page download section, not the release notes', () => {
    setMesUpstreamTestMode(false)
    expect(apimesManualDownloadUrl('https://www.apimes.com/studio/changelog')).toBe(
      APIMES_STUDIO_DOWNLOAD_PAGE_URL
    )
  })

  it('keeps the upstream release page in upstream mode', () => {
    setMesUpstreamTestMode(true)
    const url = 'https://github.com/stablyai/orca/releases/tag/v1.4.0'
    expect(apimesManualDownloadUrl(url)).toBe(url)
  })
})
