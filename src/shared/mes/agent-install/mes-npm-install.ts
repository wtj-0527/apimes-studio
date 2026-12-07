// Mes fork layer (docs/mes/FORK.md): the agents that install from npm (`npm install -g …`: Pi,
// Auggie, Cline, CodeBuddy, DSH) failed with "npm: command not found" on a machine without
// Node.js. Their install line first gets Node.js where npm is missing: nvm's installer (no sudo,
// Node lives in ~/.nvm and nvm adds itself to the shell rc files, so the app's PATH read finds
// the agent afterwards) and the current LTS. Runs under bash so it works from any login shell.
import { isMesForkActive } from '../../branding/mes-fork-mode'

export const NVM_INSTALL_URL = 'https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh'

const NPM_GLOBAL_INSTALL = /^npm install -g [@\w./-]+$/

const ENSURE_NODE =
  'command -v npm >/dev/null 2>&1 || ' +
  `{ [ -s "$HOME/.nvm/nvm.sh" ] || curl -fsSL ${NVM_INSTALL_URL} | bash; ` +
  '. "$HOME/.nvm/nvm.sh" && nvm install --lts; }'

/** `command` unchanged, or for an npm global install, one that installs Node.js first if needed. */
export function withNodeForNpmInstall(command: string): string {
  if (!isMesForkActive() || !NPM_GLOBAL_INSTALL.test(command)) {
    return command
  }
  return `bash -c '${ENSURE_NODE} && ${command}'`
}
