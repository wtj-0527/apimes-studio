import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'
import { UpdaterSetup } from './updater-setup'

type FakeToken = { cancelled: boolean; onCancel: (() => void) | null; cancel: () => void }

const { autoUpdater, nativeUpdater } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn<() => Promise<unknown>>(),
      downloadUpdate: vi.fn<() => Promise<string[]>>(),
      quitAndInstall: vi.fn()
    }),
    nativeUpdater: new EventEmitter()
  }
})

vi.mock('./electron-updater-proxy-session')
vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0' }),
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter()
}))
vi.mock('../electron-updater-loader', () => ({
  loadElectronAutoUpdater: () => autoUpdater,
  createUpdateCancellationToken: (): FakeToken => {
    const token: FakeToken = {
      cancelled: false,
      onCancel: null,
      cancel: () => {
        token.cancelled = true
        token.onCancel?.()
      }
    }
    return token
  }
}))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-prerelease-feed', async (original) => ({
  ...(await original<typeof PrereleaseFeed>()),
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: ['v1.1.0'] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

const GONE = (version: string): Error =>
  new Error(
    `Cannot download "https://download.apimes.com/desktop/nightly/${version}/update-macos-arm64.zip", status 404: `
  )

describe('a download whose release files were removed', () => {
  let offered: string

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.downloadUpdate.mockReset()
    autoUpdater.checkForUpdates.mockReset()
    offered = '1.1.0'
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: offered })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  async function offer(): Promise<UpdaterSetup> {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
    return updater
  }

  it('checks the feed again and offers the release that replaced it', async () => {
    const updater = await offer()
    offered = '1.2.0'
    autoUpdater.downloadUpdate.mockRejectedValueOnce(GONE('1.1.0'))
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.2.0' })
  })

  it('checks again only once while the feed still offers the removed release', async () => {
    const updater = await offer()
    autoUpdater.downloadUpdate.mockRejectedValue(GONE('1.1.0'))
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'error' })
  })

  it('keeps Retry Download for other failures', async () => {
    const updater = await offer()
    autoUpdater.downloadUpdate.mockRejectedValueOnce(new Error('net::ERR_CONNECTION_RESET'))
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'error' })
  })
})
