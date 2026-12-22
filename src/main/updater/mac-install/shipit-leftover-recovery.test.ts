import { mkdtemp, mkdir, rm, writeFile, readFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { macCoordinationRoots } from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { prepareShipItStaging } from './shipit-leftover-recovery'

it('protects legacy locks and late staging owners but recovers from damaged locks', async () => {
  const home = await mkdtemp(join(tmpdir(), 'shipit-'))
  setApimesUpstreamTestMode(false)
  try {
    const roots = macCoordinationRoots(home)
    const peer = join(roots.alternate!, 'bundle-coordination')
    const cacheDir = join(home, 'cache')
    const state = join(cacheDir, 'ShipItState.plist')
    const owners = join(peer, 'shipit-staging-owners')
    const lock = join(peer, 'install.lock')
    await mkdir(cacheDir)
    await mkdir(owners, { recursive: true })
    await writeFile(state, 'staged')
    await writeFile(lock, JSON.stringify({ pid: 42 }))
    const deps = {
      roots,
      cacheDir,
      bundleId: 'test',
      pid: 1,
      isProcessAlive: (pid: number) => pid === 42,
      listProcesses: async () => ''
    }
    expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason: 'locked' })
    expect(
      await readFile(
        join(roots.primary, 'bundle-coordination', 'shipit-staging-owners', '1'),
        'utf8'
      )
    ).toBe('')
    const primary = join(roots.primary, 'bundle-coordination', 'install.lock')
    const expired = new Date('2001-01-01T00:00:00Z')
    for (const path of [lock, primary]) {
      await writeFile(path, '{')
      expect(await prepareShipItStaging(deps)).toEqual({ kind: 'skipped', reason: 'locked' })
      await utimes(path, expired, expired)
    }

    expect(
      await prepareShipItStaging({
        ...deps,
        listProcesses: async () => {
          await writeFile(join(owners, '42'), '')
          return ''
        }
      })
    ).toEqual({ kind: 'skipped', reason: 'owner-live' })
    expect(await readFile(state, 'utf8')).toBe('staged')
    await rm(join(owners, '42'))
    expect(await prepareShipItStaging(deps)).toEqual({
      kind: 'recovered',
      removed: ['ShipItState.plist']
    })
  } finally {
    setApimesUpstreamTestMode(true)
    await rm(home, { recursive: true, force: true })
  }
})
