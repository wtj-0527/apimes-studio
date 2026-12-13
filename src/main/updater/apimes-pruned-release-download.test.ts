import { describe, expect, it } from 'vitest'
import { isPrunedReleaseDownload } from './apimes-pruned-release-download'

describe('isPrunedReleaseDownload', () => {
  it('matches the 404 electron-updater reports for a removed release file', () => {
    expect(
      isPrunedReleaseDownload(
        'Cannot download "https://download.apimes.com/desktop/nightly/0.0.2-nightly.161/update-macos-arm64.zip", status 404: '
      )
    ).toBe(true)
  })

  it('leaves other download failures to the normal retry', () => {
    expect(isPrunedReleaseDownload('Cannot download "https://x/y.zip", status 503: ')).toBe(false)
    expect(isPrunedReleaseDownload('net::ERR_CONNECTION_RESET')).toBe(false)
    expect(isPrunedReleaseDownload('sha512 checksum mismatch, status 404 unrelated')).toBe(false)
  })
})
