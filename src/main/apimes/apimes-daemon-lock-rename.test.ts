import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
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

describe('server lock', () => {
  let root: string
  let lock: LockModule
  beforeEach(async () => {
    setApimesUpstreamTestMode(false)
    vi.resetModules()
    lock = await import('../orcad/instance-lock/orcad-instance-lock')
    root = mkdtempSync(join(tmpdir(), 'apimes-daemon-lock-'))
  })
  afterEach(() => {
    setApimesUpstreamTestMode(true)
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
})
