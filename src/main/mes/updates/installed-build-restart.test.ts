import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { normalizeAutomaticUpdateMode } from '../../../shared/updater/automatic-update-mode'
import {
  createInstalledBuildRestartCheck,
  type InstalledBuildIdentity
} from './installed-build-restart'

const launched: InstalledBuildIdentity = { ino: 1, size: 100, mtimeMs: 10 }
const reinstalled: InstalledBuildIdentity = { ino: 2, size: 120, mtimeMs: 20 }

function setup(initial: InstalledBuildIdentity | null = launched) {
  let identity = initial
  let blocking = false
  let handledElsewhere = false
  const restart = vi.fn()
  const notifyWaiting = vi.fn()
  const check = createInstalledBuildRestartCheck({
    readIdentity: () => identity,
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
  it('stays put while the installed build is the one that launched', () => {
    const s = setup()
    expect(s.check()).toBe('idle')
    expect(s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })

  it('restarts once the new build is the same on two checks in a row', () => {
    const s = setup()
    s.install(null) // the package manager removed the old file
    expect(s.check()).toBe('settling')
    s.install({ ...reinstalled, size: 60 }) // still writing
    expect(s.check()).toBe('settling')
    s.install(reinstalled)
    expect(s.check()).toBe('settling')
    expect(s.restart).not.toHaveBeenCalled()
    expect(s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
    expect(s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
  })

  it('waits for running terminals and agents, telling the user once', () => {
    const s = setup()
    s.setBlocking(true)
    s.install(reinstalled)
    s.check()
    expect(s.check()).toBe('waiting')
    expect(s.check()).toBe('waiting')
    expect(s.notifyWaiting).toHaveBeenCalledTimes(1)
    expect(s.restart).not.toHaveBeenCalled()
    s.setBlocking(false)
    expect(s.check()).toBe('restarting')
    expect(s.restart).toHaveBeenCalledTimes(1)
  })

  it('leaves in-app updates and quits to their own restart', () => {
    const s = setup()
    s.setHandledElsewhere(true)
    s.install(reinstalled)
    s.check()
    expect(s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })

  it('does nothing when the executable could not be read at launch', () => {
    const s = setup(null)
    s.install(reinstalled)
    s.check()
    expect(s.check()).toBe('idle')
    expect(s.restart).not.toHaveBeenCalled()
  })
})

describe('default update behavior', () => {
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => setMesUpstreamTestMode(true))

  it('installs updates by itself unless the user chose otherwise', () => {
    expect(normalizeAutomaticUpdateMode(undefined)).toBe('auto')
    expect(normalizeAutomaticUpdateMode(undefined, false)).toBe('notify')
    expect(normalizeAutomaticUpdateMode('notify')).toBe('notify')
    expect(normalizeAutomaticUpdateMode('off')).toBe('off')
  })

  it('keeps the upstream default for upstream suites', () => {
    setMesUpstreamTestMode(true)
    expect(normalizeAutomaticUpdateMode(undefined)).toBe('notify')
  })
})
