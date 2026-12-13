/** Drop inherited Orca history paths so nested apps cannot reuse the outer pane's worktree history. */

/** Must match hashWorktreeId. */
import { orcaRemoteDirName, escapeForRegExp } from '../../../shared/branding/apimes-machine-names'
const WORKTREE_HASH = '[0-9a-f]{16}'
const HISTORY_FILE = '(?:zsh|bash)_history'

// Match layout rather than a resolved root: daemon and relay cannot derive desktop userData.
const APIMES_STUDIO_MINTED_HISTFILE = new RegExp(
  '/(?:' +
    // Desktop: <userData>/terminal-history/<hash>/<file>
    `terminal-history/${WORKTREE_HASH}/${HISTORY_FILE}` +
    '|' +
    // Desktop WSL retains this tail after translation to /mnt/<drive>/... .
    `terminal-history-wsl/[^/]+/${WORKTREE_HASH}/${HISTORY_FILE}` +
    '|' +
    // Relay: ~/.apimes-studio-remote/terminal-history/<hash>-<file>
    `${escapeForRegExp(orcaRemoteDirName())}/terminal-history/${WORKTREE_HASH}-${HISTORY_FILE}` +
    ')$'
)

export function isOrcaMintedHistFile(value: string | undefined): boolean {
  return typeof value === 'string' && APIMES_STUDIO_MINTED_HISTFILE.test(value.replace(/\\/g, '/'))
}

export function dropInheritedOrcaHistFile(env: Record<string, string | undefined>): void {
  if (isOrcaMintedHistFile(env.HISTFILE)) {
    delete env.HISTFILE
  }
}
