import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: true }, net: { fetch: vi.fn() } }))

import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import {
  isMesManualInstall,
  mesPinnedReleasesAvailable,
  mesUpdateChannel,
  resolveMesReleaseFeed,
  setMesManualInstall
} from './mes-update-feed'

const FEED = 'https://download.apimes.com/desktop'

function manifest(body: unknown, status = 200) {
  return vi.fn(
    async (_url: string, _init: { signal: AbortSignal }) =>
      new Response(JSON.stringify(body), { status })
  )
}

describe('APIMes Studio update feed', () => {
  // The test setup runs suites in upstream mode; these check the Mes build.
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => {
    setMesUpstreamTestMode(true)
    setMesManualInstall({ state: 'current' })
    vi.unstubAllGlobals()
  })

  it('follows the channel of the running build', () => {
    expect(mesUpdateChannel('0.0.0-nightly.72')).toBe('nightly')
    expect(mesUpdateChannel('0.2.0')).toBe('stable')
  })

  it('pins the folder of a newer build on the same channel', async () => {
    const fetchImpl = manifest({ version: '0.0.0-nightly.73', macSigned: false })
    await expect(resolveMesReleaseFeed('0.0.0-nightly.72', FEED, fetchImpl)).resolves.toEqual({
      state: 'newer',
      version: '0.0.0-nightly.73',
      url: `${FEED}/nightly/0.0.0-nightly.73`,
      macSigned: false
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${FEED}/nightly/latest.json`)
  })

  it('reports no update for the same or an older build', async () => {
    await expect(
      resolveMesReleaseFeed('0.0.0-nightly.72', FEED, manifest({ version: '0.0.0-nightly.72' }))
    ).resolves.toEqual({ state: 'current' })
    await expect(
      resolveMesReleaseFeed('0.3.0', FEED, manifest({ version: '0.2.9' }))
    ).resolves.toEqual({ state: 'current' })
  })

  it('fails the check on an unreadable manifest instead of claiming up to date', async () => {
    await expect(resolveMesReleaseFeed('0.2.0', FEED, manifest({}, 404))).rejects.toThrow(
      'HTTP 404'
    )
    await expect(resolveMesReleaseFeed('0.2.0', FEED, manifest({ version: 7 }))).rejects.toThrow(
      'no version'
    )
  })

  it('sends an unsigned Mac build to the download page', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    try {
      setMesManualInstall({ state: 'newer', version: '1', url: FEED, macSigned: false })
      expect(isMesManualInstall()).toBe(true)
      setMesManualInstall({ state: 'newer', version: '1', url: FEED, macSigned: true })
      expect(isMesManualInstall()).toBe(false)
    } finally {
      if (platform) {
        Object.defineProperty(process, 'platform', platform)
      }
    }
  })

  it('keeps Orca pinned releases for upstream only', () => {
    expect(mesPinnedReleasesAvailable()).toBe(false)
    setMesUpstreamTestMode(true)
    expect(mesPinnedReleasesAvailable()).toBe(true)
  })
})
