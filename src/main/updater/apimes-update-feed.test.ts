import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { followsStableChannel, loadStableChannel, setStableChannel } from './apimes-stable-channel'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: true }, net: { fetch: vi.fn() } }))

import { setApimesUpstreamTestMode } from '#shared/branding/apimes-fork-mode'
import {
  isApimesManualInstall,
  apimesPinnedReleasesAvailable,
  apimesUpdateChannel,
  resolveApimesReleaseFeed,
  setApimesManualInstall
} from './apimes-update-feed'

const FEED = 'https://download.apimes.com/desktop'

function manifest(body: unknown, status = 200) {
  return vi.fn(
    async (_url: string, _init: { signal: AbortSignal }) =>
      new Response(JSON.stringify(body), { status })
  )
}

describe('APIMes Studio update feed', () => {
  // The test setup runs suites in upstream mode; these check the APIMes build.
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => {
    setApimesUpstreamTestMode(true)
    setApimesManualInstall({ state: 'current' })
    vi.unstubAllGlobals()
  })

  it('keeps a nightly on stable across restarts without falling back or downgrading', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stable-feed-'))
    const current = '0.0.8-nightly.12'
    try {
      await loadStableChannel(dir, 'fixture')
      await setStableChannel(true)
      await loadStableChannel(dir, 'other')
      expect(followsStableChannel()).toBe(false)
      await loadStableChannel(dir, 'fixture')
      const older = manifest({ version: '0.0.7' })
      expect(await resolveApimesReleaseFeed(current, FEED, older)).toEqual({ state: 'current' })
      expect(older.mock.calls.map(([url]) => url)).toEqual([`${FEED}/stable/latest.json`])
      const latest = manifest({ version: '0.0.8', macVersion: '0.0.7', macSigned: true })
      expect(await resolveApimesReleaseFeed(current, FEED, latest, 'darwin')).toEqual({
        state: 'current'
      })
      expect(await resolveApimesReleaseFeed(current, FEED, latest, 'linux')).toEqual({
        state: 'newer',
        version: '0.0.8',
        url: `${FEED}/stable/0.0.8`,
        macSigned: true
      })
      const nightly = manifest({ version: '0.0.8-nightly.13' })
      expect(await resolveApimesReleaseFeed(current, FEED, nightly)).toEqual({ state: 'current' })
      await setStableChannel(false)
      expect(await resolveApimesReleaseFeed(current, FEED, nightly)).toMatchObject({
        url: `${FEED}/nightly/0.0.8-nightly.13`
      })
    } finally {
      await setStableChannel(false)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('follows the channel of the running build', () => {
    expect(apimesUpdateChannel('0.0.0-nightly.72')).toBe('nightly')
    expect(apimesUpdateChannel('0.2.0')).toBe('stable')
  })

  it('takes a test installation forward to stable without following nightly or downgrading', async () => {
    const current = '0.0.4-test.42'
    const older = manifest({ version: '0.0.3' })
    await expect(resolveApimesReleaseFeed(current, FEED, older)).resolves.toEqual({
      state: 'current'
    })
    expect(older.mock.calls[0]?.[0]).toBe(`${FEED}/stable/latest.json`)
    await expect(
      resolveApimesReleaseFeed(current, FEED, manifest({ version: '0.0.5-nightly.1' }))
    ).resolves.toEqual({ state: 'current' })
    const stable = manifest({ version: '0.0.4', macSigned: true })
    await expect(resolveApimesReleaseFeed(current, FEED, stable)).resolves.toEqual({
      state: 'newer',
      version: '0.0.4',
      url: `${FEED}/stable/0.0.4`,
      macSigned: true
    })
  })

  it('pins the folder of a newer build on the same channel', async () => {
    const fetchImpl = manifest({ version: '0.0.2-nightly.73', macSigned: false })
    await expect(resolveApimesReleaseFeed('0.0.2-nightly.72', FEED, fetchImpl)).resolves.toEqual({
      state: 'newer',
      version: '0.0.2-nightly.73',
      url: `${FEED}/nightly/0.0.2-nightly.73`,
      macSigned: false
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${FEED}/nightly/latest.json`)
  })

  it('reports no update for the same or an older build', async () => {
    await expect(
      resolveApimesReleaseFeed('0.0.2-nightly.72', FEED, manifest({ version: '0.0.2-nightly.72' }))
    ).resolves.toEqual({ state: 'current' })
    await expect(
      resolveApimesReleaseFeed('0.3.0', FEED, manifest({ version: '0.2.9' }))
    ).resolves.toEqual({ state: 'current' })
  })

  it('moves pre-stable nightlies to the first stable release', async () => {
    const byChannel = (stable: unknown, stableStatus = 200) =>
      vi.fn(async (url: string, _init: { signal: AbortSignal }) =>
        url.includes('/stable/')
          ? new Response(JSON.stringify(stable), { status: stableStatus })
          : new Response(JSON.stringify({ version: '0.0.2-nightly.110' }), { status: 200 })
      )
    await expect(
      resolveApimesReleaseFeed(
        '0.0.0-nightly.101',
        FEED,
        byChannel({ version: '0.0.1', macSigned: true })
      )
    ).resolves.toEqual({
      state: 'newer',
      version: '0.0.1',
      url: `${FEED}/stable/0.0.1`,
      macSigned: true
    })
    // No stable build yet: keep following nightly.
    await expect(
      resolveApimesReleaseFeed('0.0.0-nightly.101', FEED, byChannel({}, 404))
    ).resolves.toMatchObject({ state: 'newer', url: `${FEED}/nightly/0.0.2-nightly.110` })
    // Nightlies numbered after a stable release stay on nightly.
    const later = byChannel({ version: '0.0.1' })
    await expect(resolveApimesReleaseFeed('0.0.2-nightly.105', FEED, later)).resolves.toMatchObject(
      {
        url: `${FEED}/nightly/0.0.2-nightly.110`
      }
    )
    expect(later.mock.calls.map(([url]) => url)).toEqual([`${FEED}/nightly/latest.json`])
  })

  it('follows the macOS build on a Mac, which Apple notarizes after the others', async () => {
    const fetchImpl = manifest({
      version: '0.0.2-nightly.80',
      macVersion: '0.0.2-nightly.78',
      macSigned: true
    })
    await expect(
      resolveApimesReleaseFeed('0.0.2-nightly.77', FEED, fetchImpl, 'darwin')
    ).resolves.toEqual({
      state: 'newer',
      version: '0.0.2-nightly.78',
      url: `${FEED}/nightly/0.0.2-nightly.78`,
      macSigned: true
    })
    await expect(
      resolveApimesReleaseFeed('0.0.2-nightly.78', FEED, fetchImpl, 'darwin')
    ).resolves.toEqual({ state: 'current' })
    await expect(
      resolveApimesReleaseFeed('0.0.2-nightly.78', FEED, fetchImpl, 'linux')
    ).resolves.toMatchObject({ state: 'newer', version: '0.0.2-nightly.80' })
    // Manifests from before macVersion name one version for every system.
    await expect(
      resolveApimesReleaseFeed(
        '0.0.2-nightly.79',
        FEED,
        manifest({ version: '0.0.2-nightly.80' }),
        'darwin'
      )
    ).resolves.toMatchObject({ state: 'newer', version: '0.0.2-nightly.80' })
  })

  it('fails the check on an unreadable manifest instead of claiming up to date', async () => {
    await expect(resolveApimesReleaseFeed('0.2.0', FEED, manifest({}, 404))).rejects.toThrow(
      'HTTP 404'
    )
    await expect(resolveApimesReleaseFeed('0.2.0', FEED, manifest({ version: 7 }))).rejects.toThrow(
      'no version'
    )
  })

  it('sends an unsigned Mac build to the download page', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    try {
      setApimesManualInstall({ state: 'newer', version: '1', url: FEED, macSigned: false })
      expect(isApimesManualInstall()).toBe(true)
      setApimesManualInstall({ state: 'newer', version: '1', url: FEED, macSigned: true })
      expect(isApimesManualInstall()).toBe(false)
    } finally {
      if (platform) {
        Object.defineProperty(process, 'platform', platform)
      }
    }
  })

  it('keeps Orca pinned releases for upstream only', () => {
    expect(apimesPinnedReleasesAvailable()).toBe(false)
    setApimesUpstreamTestMode(true)
    expect(apimesPinnedReleasesAvailable()).toBe(true)
  })
})
