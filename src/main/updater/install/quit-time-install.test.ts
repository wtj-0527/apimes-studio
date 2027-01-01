import { loadStableChannel, setStableChannel } from '../apimes-stable-channel'
import { setApimesUpstreamTestMode } from '#shared/branding/apimes-fork-mode'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getQuitInstallMarkerPath } from '#shared/remote-runtime/bootstrap/quit-install-marker'
import type { AppUpdateOutcome } from '#shared/telemetry/schemas/telemetry-app-event-schemas'

const mocks = vi.hoisted(() => ({
  native: { autoInstallOnAppQuit: true },
  userData: ''
}))
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '1.5.0' } }))
vi.mock('../mac-install/updater-mac-install', () => ({ isMacInstallerReady: () => false }))
vi.mock('../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => mocks.userData
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => mocks.native }))
import { createUpdaterCollaborators } from '../updater-collaborators'
import { setUpdaterOutcomeSink } from '../lifecycle/updater-state'

const originalPlatform = process.platform
beforeEach(() => {
  mocks.userData = mkdtempSync(join(tmpdir(), 'orca-quit-marker-'))
})
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  setUpdaterOutcomeSink(null)
  rmSync(mocks.userData, { recursive: true, force: true })
})

/** Finishes a download and quits, as a user who never pressed Restart would. */
async function quitWithDownload(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform })
  const outcomes: AppUpdateOutcome[] = []
  setUpdaterOutcomeSink((outcome) => outcomes.push(outcome))
  let lastCheckAt: number | null = 1_000
  const { settings, feed, available, status, quitTimeInstall } = createUpdaterCollaborators()
  settings.connect({ setLastUpdateCheckAt: (at) => (lastCheckAt = at) })
  feed.autoUpdater()
  quitTimeInstall.setSupported(true)
  available.offer('1.6.0')
  quitTimeInstall.applyToOffer(false)
  const installsAfterOffer = mocks.native.autoInstallOnAppQuit
  quitTimeInstall.acceptsDownload('1.6.0', false)
  status.send({ state: 'downloaded', version: '1.6.0' })
  quitTimeInstall.prepareForQuit()
  await quitTimeInstall.recordInstallOnQuit()
  return {
    installs: [installsAfterOffer, mocks.native.autoInstallOnAppQuit],
    blocksOrcaOpen: existsSync(getQuitInstallMarkerPath(mocks.userData)),
    lastCheckAt,
    outcomes
  }
}

// STA-40784: the silent NSIS install leaves Orca.exe and the CLI missing while it runs.
it('never installs on a plain Windows quit, and offers the download again at the next launch', async () => {
  const quit = { stage: 'install', trigger: 'quit' }
  expect(await quitWithDownload('win32')).toEqual({
    installs: [false, false],
    blocksOrcaOpen: false,
    lastCheckAt: null,
    outcomes: [{ ...quit, result: 'deferred', reason: 'restart_required' }]
  })
  expect(await quitWithDownload('linux')).toEqual({
    installs: [true, true],
    blocksOrcaOpen: true,
    lastCheckAt: 1_000,
    outcomes: [{ ...quit, result: 'handoff', reason: 'none' }]
  })
})

it('keeps a withdrawn nightly out of the native installer even as the next offer arrives', async () => {
  setApimesUpstreamTestMode(false)
  await loadStableChannel(mocks.userData, 'fixture')
  try {
    const { feed, available, status, quitTimeInstall, teamRules } = createUpdaterCollaborators()
    feed.autoUpdater()
    quitTimeInstall.setSupported(true)
    const nightly = '1.6.0-nightly.2'
    Object.defineProperty(process, 'platform', { value: 'linux' })
    available.offer(nightly)
    quitTimeInstall.applyToOffer(false)
    expect(quitTimeInstall.acceptsDownload(nightly, false)).toBe(true)
    status.send({ state: 'downloaded', version: nightly })
    expect(mocks.native.autoInstallOnAppQuit).toBe(true)
    await setStableChannel(true)
    expect(teamRules.allows(nightly)).toBe(false)
    quitTimeInstall.withdrawDownload()
    available.offer('1.6.0')
    quitTimeInstall.applyToOffer(false)
    quitTimeInstall.prepareForQuit()
    expect(mocks.native.autoInstallOnAppQuit).toBe(false)
    expect(quitTimeInstall.acceptsDownload('1.6.0', false)).toBe(true)
    expect(mocks.native.autoInstallOnAppQuit).toBe(true)
  } finally {
    await setStableChannel(false)
    setApimesUpstreamTestMode(true)
  }
})

it('stages a Mac nightly for normal quit until the installation switches to stable', async () => {
  setApimesUpstreamTestMode(false)
  await loadStableChannel(mocks.userData, 'fixture')
  try {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const { feed, available, status, downloads, quitTimeInstall, teamRules } =
      createUpdaterCollaborators()
    feed.autoUpdater()
    quitTimeInstall.setSupported(true)
    const version = '1.6.0-nightly.2'
    available.offer(version)
    downloads.publishOffer(
      { state: 'available', version, changelog: null },
      { eligible: false, backgroundCheck: false }
    )
    expect(quitTimeInstall.acceptsDownload(version, false)).toBe(true)
    expect(mocks.native.autoInstallOnAppQuit).toBe(true)
    status.send({ state: 'downloaded', version })
    quitTimeInstall.prepareForQuit()
    await quitTimeInstall.recordInstallOnQuit()
    expect(existsSync(getQuitInstallMarkerPath(mocks.userData))).toBe(true)
    await setStableChannel(true, () => quitTimeInstall.withdrawDownload())
    expect(teamRules.allows('1.6.0-nightly.3')).toBe(false)
    expect(teamRules.allows('1.6.0')).toBe(true)
  } finally {
    await setStableChannel(false)
    setApimesUpstreamTestMode(true)
  }
})
