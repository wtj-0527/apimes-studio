import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { normalizeAutomaticUpdateMode } from '../../../shared/updater/automatic-update-mode'
import {
  createInstalledBuildRestartCheck,
  nextCheckDelayMs,
  type InstalledBuildIdentity
} from './installed-build-restart'

const launched: InstalledBuildIdentity = { ino: 1, size: 100, mtimeMs: 10 }
const reinstalled: InstalledBuildIdentity = { ino: 2, size: 120, mtimeMs: 20 }

async function setup(initial: InstalledBuildIdentity | null = launched) {
  let identity = initial
  let blocking = false
  let handledElsewhere = false
  const restart = vi.fn()
  const notifyWaiting = vi.fn()
  const check = await createInstalledBuildRestartCheck({
    readIdentity: async () => identity,
    hasBlockingWork: () => blocking,
    isRestartHandledElsewhere: () => handledElsewhere,
    notifyWaiting,
    restart
  })
  return {
    check,
    restart,
    notifyWaiting,
    install: (next: InstalledBuildIdentity | null) => {
      identity = next
    },
    setBlocking: (on: boolean) => {
      blocking = on
    },
    setHandledElsewhere: (on: boolean) => {
      handledElsewhere = on
    }
  }
}

describe('restart after a manual reinstall', () => {
  it('stays put while the installed build is the one that launched', async () => {
    const s = await setup()
    expect(await s.check()).toBe('idle')
    expect(await s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })

  it('restarts once the new build is the same on two checks in a row', async () => {
    const s = await setup()
    s.install(null) // the package manager removed the old file
    expect(await s.check()).toBe('settling')
    s.install({ ...reinstalled, size: 60 }) // still writing
    expect(await s.check()).toBe('settling')
    s.install(reinstalled)
    expect(await s.check()).toBe('settling')
    expect(s.restart).not.toHaveBeenCalled()
    expect(await s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
    expect(await s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
  })

  it('waits for running terminals and agents, telling the user once', async () => {
    const s = await setup()
    s.setBlocking(true)
    s.install(reinstalled)
    await s.check()
    expect(await s.check()).toBe('waiting')
    expect(await s.check()).toBe('waiting')
    expect(s.notifyWaiting).toHaveBeenCalledTimes(1)
    expect(s.restart).not.toHaveBeenCalled()
    s.setBlocking(false)
    expect(await s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
  })

  it('leaves in-app updates and quits to their own restart', async () => {
    const s = await setup()
    s.setHandledElsewhere(true)
    s.install(reinstalled)
    await s.check()
    expect(await s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })

  it('does nothing when the executable could not be read at launch', async () => {
    const s = await setup(null)
    s.install(reinstalled)
    await s.check()
    expect(await s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })
})

describe('when to check again', () => {
  it('checks soon while an install settles and backs off while work runs', () => {
    expect(nextCheckDelayMs('settling', 0)).toBe(5_000)
    expect(nextCheckDelayMs('settling', 60)).toBeNull()
    expect(nextCheckDelayMs('waiting', 0)).toBe(30_000)
    expect(nextCheckDelayMs('waiting', 1)).toBe(60_000)
    expect(nextCheckDelayMs('waiting', 9)).toBe(300_000)
    expect(nextCheckDelayMs('idle', 0)).toBeNull()
    expect(nextCheckDelayMs('restarting', 0)).toBeNull()
  })
})

describe('default update behavior', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it('installs updates by itself unless the user chose otherwise', () => {
    expect(normalizeAutomaticUpdateMode(undefined)).toBe('auto')
    expect(normalizeAutomaticUpdateMode(undefined, false)).toBe('notify')
    expect(normalizeAutomaticUpdateMode('notify')).toBe('notify')
    expect(normalizeAutomaticUpdateMode('off')).toBe('off')
  })

  it('keeps the upstream default for upstream suites', () => {
    setApimesUpstreamTestMode(true)
    expect(normalizeAutomaticUpdateMode(undefined)).toBe('notify')
  })
})
