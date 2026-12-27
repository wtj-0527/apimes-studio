import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../src/shared/branding/apimes-fork-mode'
import { artifactList } from './artifact-list'

const readPage = (shareUrl: string) =>
  artifactList.read({
    status: 'ok',
    value: {
      artifacts: [
        {
          shareUrl,
          artifact: {
            slug: 'report_-1',
            title: 'Report',
            sourceContentType: 'text/html',
            updatedAt: '2026-01-01T00:00:00Z',
            expiresAt: '2026-02-01T00:00:00Z'
          }
        }
      ]
    }
  })

describe('artifact share links in APIMes Studio', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it('reads a page of artifacts shared on the APIMes share site', () => {
    expect(readPage('https://share.apimes.com/a/report_-1')).toMatchObject({
      compatible: true,
      value: {
        status: 'ok',
        value: {
          artifacts: [{ shareUrl: 'https://share.apimes.com/a/report_-1', title: 'Report' }]
        }
      }
    })
  })

  // The viewer loads this address in a WebView, so no other site may get through.
  it.each([
    'https://share.onorca.dev/a/report_-1',
    'https://example.com/a/report_-1',
    'https://apimes.com/a/report_-1',
    'https://other.apimes.com/a/report_-1',
    'https://shareXapimes.com/a/report_-1',
    'https://share.apimes.com.example.com/a/report_-1',
    'https://share.apimes.com@example.com/a/report_-1',
    'https://user@share.apimes.com/a/report_-1',
    'https://share.apimes.com:8443/a/report_-1',
    'http://share.apimes.com/a/report_-1',
    'https://share.apimes.com/skills/report_-1',
    'https://share.apimes.com/a/',
    'https://share.apimes.com/a/../login',
    'https://share.apimes.com/a/report_-1/more',
    'https://share.apimes.com/a/report_-1?next=1',
    'https://share.apimes.com/a/report_-1#top',
    'https://share.apimes.com/a/report_-1\n'
  ])('rejects %j', (shareUrl) => {
    expect(readPage(shareUrl)).toMatchObject({
      compatible: false,
      issues: [{ path: 'value.artifacts.0.shareUrl' }]
    })
  })
})
