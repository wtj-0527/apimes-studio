import { expect, it, vi } from 'vitest'
import { postDesktop, DesktopReportError } from './desktop-report.js'

const api = { url: 'http://relay.test/report', secret: 'test' }
function response(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
}

it.each([
  [429, { code: 'RATE_LIMITED' }],
  [401, { error: 'invalid_token' }],
  [403, '<gateway html>'],
  [502, '<gateway html>']
])('classifies gateway response %i as temporary', async (status, body) => {
  response(status, body)
  await expect(postDesktop(api, true, 'consume', {})).rejects.toMatchObject({ permanent: false })
})

it('classifies a matching revocation as permanent', async () => {
  response(410, { error: 'revoked' })
  await expect(postDesktop(api, true, 'watch', {})).rejects.toMatchObject({ permanent: true })
})

it('classifies timeout as a temporary network failure', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timed out', 'AbortError') }))
  await expect(postDesktop(api, true, 'watch', {})).rejects.toThrow('timed out')
})
