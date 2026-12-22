import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'

it('uses the legacy settlement only when strictly newer than the current one', async () => {
  setApimesUpstreamTestMode(false)
  const home = await mkdtemp(join(tmpdir(), 'history-downgrade-'))
  try {
    const { recordSettledConflicts, areMergeFoldersSettled } =
      await import('./codex-account-history-settled-conflicts')
    const folder = 'sessions.apimes-studio-profile-merge'
    await mkdir(join(home, folder))
    const folders = await readdir(home, { withFileTypes: true })
    const now = 1000
    await recordSettledConflicts(home, 'store', now)
    const old = join(home, '.orca-history-settled-conflicts.json')
    await writeFile(
      old,
      JSON.stringify({
        version: 1,
        storeHome: 'other',
        folders: [folder],
        recheckAt: now + 10000
      })
    )
    const later = new Date('2099-01-01T00:00:00Z')
    await utimes(old, later, later)
    expect(await areMergeFoldersSettled(home, 'store', folders, now)).toBe(false)
    expect(await areMergeFoldersSettled(home, 'other', folders, now)).toBe(true)
    await utimes(join(home, '.apimes-studio-history-settled-conflicts.json'), later, later)
    expect(await areMergeFoldersSettled(home, 'store', folders, now)).toBe(true)
  } finally {
    setApimesUpstreamTestMode(true)
    await rm(home, { recursive: true, force: true })
  }
})
it('skips settled conflicts on the next startup despite unrelated account writes', async () => {
  setApimesUpstreamTestMode(false)
  const root = await mkdtemp(join(tmpdir(), 'history-startup-'))
  try {
    const { shareCodexAccountHistory } = await import('./codex-account-history-links')
    const accountHome = join(root, 'account')
    const storeHome = join(root, 'store')
    const rollout = 'rollout-2026-11-14T10-00-00-0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b.jsonl'
    for (const home of [accountHome, storeHome]) {
      await mkdir(join(home, 'sessions'), { recursive: true })
      await writeFile(join(home, 'sessions', rollout), home)
    }
    if (process.platform === 'win32') {
      await writeFile(join(accountHome, '.apimes-studio-managed-home'), 'account-1\n')
    }
    const launch = () =>
      shareCodexAccountHistory({
        accountHome,
        storeHome,
        sqliteHome: storeHome,
        indexPendingDir: join(root, 'pending'),
        platform: process.platform,
        onWarning: () => undefined
      })
    expect(await launch()).toBe('shared')
    const kept = join(accountHome, 'sessions.apimes-studio-profile-merge', rollout)
    expect(await readFile(kept, 'utf8')).toBe(accountHome)
    await rm(join(storeHome, 'sessions', rollout))
    await writeFile(join(accountHome, 'unrelated'), '')
    const later = new Date('2099-01-01T00:00:00Z')
    await utimes(accountHome, later, later)
    expect(await launch()).toBe('shared')
    expect(await readFile(kept, 'utf8')).toBe(accountHome)
  } finally {
    setApimesUpstreamTestMode(true)
    await rm(root, { recursive: true, force: true })
  }
})
