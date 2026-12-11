import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import type * as LockModuleExports from '../orcad/instance-lock/orcad-instance-lock'

type LockModule = typeof LockModuleExports

const hooks = (processIsAlive: () => boolean) => ({
  identity: () => 'uid-1000',
  version: () => '1.0.0-test',
  startedAtMs: () => 1_000,
  incarnation: () => null,
  holderIdentity: () => 'matches' as const,
  processIsAlive,
  machineIdentity: () => 'machine-a',
  dataRootIsOnLocalDisk: () => true
})

const earlierBuildRecord = JSON.stringify({
  pid: 424242,
  startedAtMs: 1,
  identity: 'uid-1000',
  version: '0.0.0-old',
  acquiredAt: '2026-01-01T00:00:00.000Z',
  nonce: 'old'
})

describe('server lock across the rename', () => {
  let root: string
  let lock: LockModule
  beforeEach(async () => {
    setMesUpstreamTestMode(false)
    vi.resetModules()
    lock = await import('../orcad/instance-lock/orcad-instance-lock')
    root = mkdtempSync(join(tmpdir(), 'mes-daemon-lock-'))
  })
  afterEach(() => {
    setMesUpstreamTestMode(true)
    rmSync(root, { recursive: true, force: true })
  })

  it('takes apimes-studio-daemon.lock', () => {
    expect(lock.APIMES_DAEMON_LOCK_FILE_NAME).toBe('apimes-studio-daemon.lock')
    lock
      .acquireOrcadInstanceLock(
        root,
        hooks(() => false)
      )
      .release()
  })

  it('refuses while an earlier build still holds orcad.lock', () => {
    writeFileSync(join(root, 'orcad.lock'), earlierBuildRecord)
    expect(() =>
      lock.acquireOrcadInstanceLock(
        root,
        hooks(() => true)
      )
    ).toThrow(/earlier build/)
    expect(existsSync(join(root, 'apimes-studio-daemon.lock'))).toBe(false)
  })

  it("removes a dead earlier build's orcad.lock and takes the new lock", () => {
    writeFileSync(join(root, 'orcad.lock'), earlierBuildRecord)
    lock
      .acquireOrcadInstanceLock(
        root,
        hooks(() => false)
      )
      .release()
    expect(existsSync(join(root, 'orcad.lock'))).toBe(false)
  })
})
