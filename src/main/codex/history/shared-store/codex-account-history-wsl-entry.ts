import { parseCodexRolloutThreadId } from '../rollouts/codex-rollout-thread-id'
import { orcaShareDirName } from '../../../../shared/branding/apimes-machine-names'
import { legacyMachine } from '../../../../shared/branding/apimes-legacy-machine'
import { mkdir, lstat, writeFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  listCodexIndexPendingRollouts,
  shareCodexAccountHistory,
  unshareCodexAccountHistory
} from './codex-account-history-links'
import { errorMessage } from '../../../../shared/errors/error-message'

// Runs inside a WSL distro on Orca's pinned Node: `<share|unshare> <account home> <store home>`.
// Prints each rollout still owed an index row, then `{"result":…,"pendingDir":…}` last.
async function main(): Promise<void> {
  const [mode, accountHome = '', storeHome = ''] = process.argv.slice(2)
  // Anything else, such as an older host's `check`, must never share or unshare.
  if (mode !== 'share' && mode !== 'unshare') {
    throw new Error(`Unknown Codex account history mode: ${mode}`)
  }
  if (!accountHome.startsWith('/') || !storeHome.startsWith('/')) {
    throw new Error('Codex account history needs absolute Linux homes')
  }
  const onWarning = (error: unknown): void => {
    console.error(errorMessage(error))
  }
  // Beside the guest's account homes, so it is per store and never inside the user's ~/.codex.
  const pendingDir = join(homedir(), '.local', 'share', orcaShareDirName(), 'codex-index-pending')
  const oldDir = join(homedir(), '.local', 'share', legacyMachine.slug, 'codex-index-pending')
  if (oldDir !== pendingDir) {
    for (const name of await listCodexIndexPendingRollouts(oldDir)) {
      if (!parseCodexRolloutThreadId(name)) {
        continue
      }
      const previous = join(oldDir, name)
      const stats = await lstat(previous).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return null
        }
        throw error
      })
      if (!stats?.isFile() || stats.size !== 0) {
        continue
      }
      await mkdir(pendingDir, { recursive: true })
      // Pending markers are empty. Publish before retiring the old name so a crash only repeats work.
      await writeFile(join(pendingDir, name), '', { flag: 'wx' }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') {
            throw error
          }
        }
      )
      await rm(previous, { force: true })
    }
  }
  let result: string
  if (mode === 'unshare') {
    const complete = await unshareCodexAccountHistory({ accountHome, storeHome, onWarning })
    result = complete ? 'unshared' : 'incomplete'
  } else {
    result = await shareCodexAccountHistory({
      accountHome,
      storeHome,
      sqliteHome: storeHome,
      indexPendingDir: pendingDir,
      platform: 'linux',
      onWarning
    })
  }
  const pending = await listCodexIndexPendingRollouts(pendingDir)
  process.stdout.write(pending.map((name) => `${name}\n`).join(''))
  process.stdout.write(`${JSON.stringify({ result, pendingDir })}\n`)
}
void main().catch((error: unknown) => {
  console.error(errorMessage(error))
  process.exitCode = 1
})
