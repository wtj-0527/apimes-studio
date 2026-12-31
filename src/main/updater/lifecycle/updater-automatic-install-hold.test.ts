import { needsRestartConfirmation } from '../../../shared/updater/update-card'
import { EventEmitter } from 'node:events'
import { app, powerMonitor } from 'electron'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'
import { UpdaterSetup } from './updater-setup'

const { autoUpdater, nativeUpdater, hasAutomaticInstallBlockingWork } = await vi.hoisted(
  async () => {
    const { EventEmitter } = await import('node:events')
    return {
      autoUpdater: Object.assign(new EventEmitter(), {
        setFeedURL: vi.fn(),
        checkForUpdates: vi.fn<() => Promise<unknown>>(),
        downloadUpdate: vi.fn(async () => []),
        quitAndInstall: vi.fn()
      }),
      nativeUpdater: new EventEmitter(),
      hasAutomaticInstallBlockingWork: vi.fn<() => boolean>()
    }
  }
)

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0' }),
  net: { fetch: async () => Response.json({ version: '1.1.0' }) },
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter()
}))
vi.mock('./electron-updater-proxy-session')
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: async () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-prerelease-feed', async (original) => ({
  ...(await original<typeof PrereleaseFeed>()),
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: ['v1.1.0'] })
}))
vi.mock('./automatic-install-blocking-work', () => ({ hasAutomaticInstallBlockingWork }))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../../window/renderer-relays/native-unload-coordinator', () => ({
  prepareRendererForUpdate: async () => () => {}
}))
const park = vi.hoisted(() => vi.fn<() => Promise<void>>(async () => {}))
vi.mock('./serve-supervisor-install-park', () => ({
  commitServeSupervisorPark: park,
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../../cli/appimage/appimage-copy-pre-extraction', () => ({
  preExtractDownloadedAppImageUpdate: async () => false
}))

describe('update restart preparation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // The reported platform; macOS adds a Squirrel staging step this harness does not emulate.
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.quitAndInstall.mockClear()
    hasAutomaticInstallBlockingWork.mockReset().mockReturnValue(true)
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.1.0' })
    })
  })

  afterEach(() => {
    app.removeAllListeners()
    powerMonitor.removeAllListeners()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('pauses for new work during download and accepts exactly one fresh restart decision', async () => {
    const updater = new UpdaterSetup()
    let work: { chats: string[]; terminals: string[] } = { chats: [], terminals: [] }
    updater.setRestartReader(() => work)
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    const preview = updater['card'].snapshot()
    expect(needsRestartConfirmation(preview.impact)).toBe(false)
    const run = (revision: string) =>
      updater.runCard('desktop', { runtimeId: 'desktop', action: 'update', revision })
    const started = await run(preview.revision)
    expect(started.card?.restartVersion).toBe('1.1.0')
    work = { chats: ['new'], terminals: ['p1'] }
    autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      automaticInstallHeld: true
    })
    const paused = updater['card'].snapshot()
    expect(paused.restartVersion).toBeUndefined()
    expect(paused.impact).toEqual({ chats: 1, terminals: 1 })
    expect(needsRestartConfirmation(paused.impact)).toBe(true)
    await expect(run(preview.revision)).rejects.toThrow('update_changed')
    work = { chats: ['replacement'], terminals: ['p1'] }
    await expect(run(paused.revision)).rejects.toThrow('update_changed')
    const fresh = updater['card'].snapshot()
    autoUpdater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('installer reached')
    })
    const attempts = await Promise.allSettled([
      run(fresh.revision),
      updater.runCard('', { runtimeId: '', action: 'update', revision: fresh.revision })
    ])
    expect(attempts.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      failurePhase: 'install',
      message: expect.stringContaining('installer reached')
    })
  })

  it('requires confirmation for an unreadable impact and leaves old clients on staged install', async () => {
    const updater = new UpdaterSetup()
    updater.setRestartReader(() => {
      throw new Error('unknown impact')
    })
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    updater.checkForRemoteServerUpdate('old-client', {})
    await vi.advanceTimersByTimeAsync(0)
    expect(needsRestartConfirmation(updater['card'].snapshot().impact)).toBe(true)
    updater.downloadRemoteServerUpdate('old-client')
    autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', version: '1.1.0' })
    expect(updater['card'].snapshot().restartVersion).toBeUndefined()
    autoUpdater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('legacy install')
    })
    expect(
      updater.installRemoteServerUpdate('old-client', { expectedVersion: '1.1.0' })
    ).toMatchObject({ accepted: true, targetVersion: '1.1.0' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      failurePhase: 'install',
      message: expect.stringContaining('legacy install')
    })
  })

  it.each(['unchanged', 'replaced', 'terminal', 'ssh', 'unknown', 'finished'] as const)(
    'rechecks the accepted targets after cleanup with the phone gone (%s)',
    async (change) => {
      let work: { chats: string[]; terminals: (string | symbol)[] } | null = {
        chats: ['a'],
        terminals: change === 'ssh' ? [Symbol('host')] : ['p1']
      }
      const updater = new UpdaterSetup()
      updater.setRestartReader(() => work)
      updater.setupAutoUpdater(null, {
        getAutomaticUpdateMode: () => 'notify',
        getLastUpdateCheckAt: Date.now,
        onBeforeQuit: () => {
          if (change === 'replaced') {
            work = { chats: ['b'], terminals: ['p1'] }
          }
          if (change === 'terminal') {
            work = { chats: ['a'], terminals: ['p2'] }
          }
          if (change === 'ssh') {
            work = { chats: ['a'], terminals: [Symbol('host')] }
          }
          if (change === 'finished') {
            work = { chats: [], terminals: [] }
          }
          if (change === 'unknown') {
            work = null
          }
        }
      })
      updater.checkForUpdatesFromMenu()
      await vi.advanceTimersByTimeAsync(0)
      const request = {
        runtimeId: 'desktop',
        action: 'update' as const,
        revision: updater['card'].snapshot().revision
      }
      await expect(updater.runCard('other', request)).rejects.toThrow('update_changed')
      await updater.runCard('desktop', request)
      await expect(updater.runCard('desktop', request)).rejects.toThrow('update_changed')
      autoUpdater.quitAndInstall.mockImplementationOnce(() => {
        throw new Error('simulated installer')
      })
      autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
      await vi.advanceTimersByTimeAsync(1000)
      expect(updater.isQuittingForUpdate()).toBe(false)
      expect(updater.getUpdateStatus()).toMatchObject(
        change === 'unchanged' || change === 'finished'
          ? { state: 'error', message: expect.stringContaining('simulated installer') }
          : { state: 'downloaded', automaticInstallHeld: true }
      )
      autoUpdater.quitAndInstall.mockReset()
    }
  )

  it.each([
    ['manual', 'cleanup'],
    ['manual', 'park'],
    ['remote', 'cleanup'],
    ['remote', 'checkpoint'],
    ['remote', 'park']
  ] as const)(
    '%s cannot reach the native installer before %s completes',
    async (trigger, pending) => {
      const gate = Promise.withResolvers<void>()
      const updater = new UpdaterSetup()
      vi.spyOn(updater['updater'].preparation, 'prepareRenderer').mockImplementation(async () => {
        if (pending === 'checkpoint') {
          await gate.promise
        }
        return trigger === 'remote'
      })
      updater.setupAutoUpdater(null, {
        getAutomaticUpdateMode: () => 'auto',
        getLastUpdateCheckAt: Date.now,
        onBeforeQuit: () => (pending === 'cleanup' ? gate.promise : undefined)
      })
      await downloadAutomatically(updater)
      expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', version: '1.1.0' })
      park.mockReturnValueOnce(pending === 'park' ? gate.promise : Promise.resolve())
      autoUpdater.quitAndInstall.mockImplementationOnce(() => {
        throw new Error('installer unavailable')
      })
      if (trigger === 'remote') {
        expect(() =>
          updater.installRemoteServerUpdate('desktop', { expectedVersion: '1.2.0' })
        ).toThrow('remote_update_version_mismatch')
        updater.installRemoteServerUpdate('desktop', { expectedVersion: '1.1.0' })
      } else {
        updater.quitAndInstall('manual')
      }
      await vi.advanceTimersByTimeAsync(1000)
      expect(updater.isQuittingForUpdate()).toBe(true)
      gate.resolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(updater.isQuittingForUpdate()).toBe(false)
      expect(updater.getUpdateStatus()).toMatchObject({
        state: 'error',
        failurePhase: 'install',
        message: expect.stringContaining('installer unavailable')
      })
    }
  )

  it('keeps a held update ready, then installs it on a later check once sessions end', async () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'auto',
      getLastUpdateCheckAt: Date.now
    })

    await downloadAutomatically(updater)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    const held = updater.getUpdateStatus()
    expect(held).toMatchObject({
      state: 'downloaded',
      version: '1.1.0',
      automaticInstallHeld: true
    })
    expect(held).not.toHaveProperty('installing')

    hasAutomaticInstallBlockingWork.mockReturnValue(false)
    await downloadAutomatically(updater)
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1)
  })
})

async function downloadAutomatically(updater: UpdaterSetup): Promise<void> {
  updater.checkForUpdates()
  await vi.advanceTimersByTimeAsync(0)
  autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
  await vi.advanceTimersByTimeAsync(1000)
}
