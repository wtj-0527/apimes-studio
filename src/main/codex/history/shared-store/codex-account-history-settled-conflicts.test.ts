import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'

it('rechecks kept conflicts after a downgrade replaces then clears its settlement', async () => {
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
    await rm(old)
    await utimes(home, later, later)
    expect(await areMergeFoldersSettled(home, 'store', folders, now)).toBe(false)
  } finally {
    setApimesUpstreamTestMode(true)
    await rm(home, { recursive: true, force: true })
  }
})
