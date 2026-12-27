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
      // Pends until its token is cancelled, like electron-updater's download.
      downloadUpdate: vi.fn(
        (token: FakeToken) =>
          new Promise<string[]>((_resolve, reject) => {
            token.onCancel = () => reject(new Error('cancelled'))
          })
      ),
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

describe('cancelling an update download', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.downloadUpdate.mockClear()
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.1.0' })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  async function startDownload(): Promise<UpdaterSetup> {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading', version: '1.1.0' })
    return updater
  }

  it('cancelling a card clears the intent even if the next download targets the same version', async () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    let terminals: string[] = []
    updater.setRestartReader(() => ({ chats: [], terminals }))
    const downloading = await updater.runCard('desktop', {
      runtimeId: 'desktop',
      action: 'update',
      revision: updater['card'].snapshot().revision
    })
    if (!downloading.card) {
      throw new Error('missing download card')
    }
    terminals = ['late']
    const cancelled = await updater.runCard('desktop', {
      runtimeId: 'desktop',
      action: 'cancel',
      revision: downloading.card.revision
    })
    expect(cancelled.card?.restartVersion).toBeUndefined()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus().state).toBe('available')
    updater.downloadRemoteServerUpdate('desktop')
    autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus().state).toBe('downloaded')
    expect(updater.isQuittingForUpdate()).toBe(false)
  })

  it('Cancel stops the download and offers the update again, without an error', async () => {
    const updater = await startDownload()
    updater.cancelDownload(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)

    // The offer still works afterwards.
    updater.downloadUpdate()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading' })
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
  })

  it('keeps a cancelled offer through empty and failed checks until a new release replaces it', async () => {
    const updater = await startDownload()
    updater.cancelDownload(false)
    await vi.advanceTimersByTimeAsync(0)
    autoUpdater.checkForUpdates
      .mockImplementationOnce(async () => {
        autoUpdater.emit('checking-for-update')
        autoUpdater.emit('update-not-available', { version: '1.0.0' })
      })
      .mockRejectedValueOnce(new Error('check failed'))
      .mockImplementationOnce(async () => {
        autoUpdater.emit('checking-for-update')
        autoUpdater.emit('update-available', { version: '1.2.0' })
      })
    for (const version of ['1.1.0', '1.1.0', '1.2.0']) {
      updater.checkForRemoteServerUpdate('desktop', {})
      await vi.advanceTimersByTimeAsync(0)
      expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version })
    }
    updater.downloadRemoteServerUpdate('desktop')
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading', version: '1.2.0' })
  })

  it('Retry starts the download over', async () => {
    const updater = await startDownload()
    updater.cancelDownload(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloading',
      version: '1.1.0',
      percent: 0
    })
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
  })

  it('does nothing when no download is running', async () => {
    const updater = new UpdaterSetup()
    updater.cancelDownload(true)
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'idle' })
  })
})
