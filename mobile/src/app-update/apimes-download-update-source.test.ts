import { describe, expect, it } from 'vitest'
import {
  APIMES_STUDIO_ANDROID_LATEST_URL,
  APIMES_STUDIO_DOWNLOAD_ORIGIN,
  APIMES_STUDIO_DOWNLOAD_PAGE_URL,
  APIMES_STUDIO_MOBILE_DOWNLOAD_URL
} from '../../../src/shared/apimes/apimes-studio-downloads'
import { createApimesDownloadUpdateSource } from './apimes-download-update-source'
import { getPairingScanErrorMessage } from '../pairing/pairing-scan-error-message'
import type { Translate } from '../i18n/mobile-i18n'

const APK = `${APIMES_STUDIO_DOWNLOAD_ORIGIN}/android/0.0.30/apimes-studio-android-0.0.30.apk`

function serving(body: unknown, status = 200): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = []
  return {
    urls,
    fetch: async (input) => {
      urls.push(String(input))
      return new Response(JSON.stringify(body), { status })
    }
  }
}

const check = (fetchImpl: typeof fetch, installed: string) =>
  createApimesDownloadUpdateSource(fetchImpl).check(installed, new AbortController().signal)

describe('Android updates from the APIMes Studio download site', () => {
  it('offers the APK when the site has a newer release', async () => {
    const site = serving({ version: '0.0.30', versionCode: 30, apkUrl: APK, sha256: 'ab' })
    await expect(check(site.fetch, '0.0.29')).resolves.toEqual({
      kind: 'available',
      version: '0.0.30',
      url: APK
    })
    // Only the download site is asked, never GitHub Releases.
    expect(site.urls).toEqual([APIMES_STUDIO_ANDROID_LATEST_URL])
  })

  it('stays current for the same, an older or a prerelease version', async () => {
    await expect(
      check(serving({ version: '0.0.30', apkUrl: APK }).fetch, '0.0.30')
    ).resolves.toEqual({
      kind: 'current'
    })
    await expect(
      check(serving({ version: '0.0.28', apkUrl: APK }).fetch, '0.0.30')
    ).resolves.toEqual({
      kind: 'current'
    })
    await expect(
      check(serving({ version: '0.0.31-rc.1', apkUrl: APK }).fetch, '0.0.30')
    ).resolves.toEqual({ kind: 'current' })
  })

  it('rejects an unreadable manifest so the checker retries later', async () => {
    await expect(check(serving({}, 404).fetch, '0.0.1')).rejects.toThrow('HTTP 404')
    await expect(check(serving({ version: '0.0.30' }).fetch, '0.0.1')).rejects.toThrow()
    await expect(
      check(serving({ version: '0.0.30', apkUrl: 'http://example.com/a.apk' }).fetch, '0.0.1')
    ).rejects.toThrow()
  })
})

describe('scanning the download code instead of a pairing code', () => {
  const t: Translate = (key) => key

  it('recognizes the download links desktops show, current and older', () => {
    for (const url of [
      APIMES_STUDIO_MOBILE_DOWNLOAD_URL,
      APIMES_STUDIO_DOWNLOAD_PAGE_URL,
      `${APIMES_STUDIO_DOWNLOAD_ORIGIN}/#mobile`
    ]) {
      expect(getPairingScanErrorMessage(url, t)).toBe('app.pairScan.downloadCodeScanned')
    }
    expect(getPairingScanErrorMessage('https://www.apimes.com/', t)).toBe(
      'app.pairScan.invalidQrCode'
    )
    expect(getPairingScanErrorMessage('https://example.com/', t)).toBe('app.pairScan.invalidQrCode')
  })
})
