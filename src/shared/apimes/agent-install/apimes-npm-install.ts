// APIMes fork layer (docs/apimes/FORK.md): the agents that install from npm (`npm install -g …`: Pi,
// Auggie, Cline, CodeBuddy, DSH) failed with "npm: command not found" on a machine without
// Node.js. Their install line first gets Node.js where npm is missing: nvm's installer (no sudo,
// Node lives in ~/.nvm and nvm adds itself to the shell rc files, so the app's PATH read finds
// the agent afterwards) and the current LTS. Runs under bash so it works from any login shell.
import { isApimesForkActive } from '../../branding/apimes-fork-mode'

// Domestic mirrors (most APIMes users are in mainland China, where GitHub and nodejs.org crawl):
// Gitee's nvm mirror serves the same install.sh (byte-identical to GitHub's v0.40.3) and the git
// tree it clones (NVM_SOURCE); npmmirror serves the Node.js builds nvm downloads.
export const NVM_INSTALL_URL = 'https://gitee.com/mirrors/nvm/raw/v0.40.3/install.sh'
export const NVM_SOURCE_MIRROR = 'https://gitee.com/mirrors/nvm.git'
export const NODE_DIST_MIRROR = 'https://npmmirror.com/mirrors/node'

const NPM_GLOBAL_INSTALL = /^npm install -g [@\w./-]+$/

const NVM_DIR_DEFAULT =
  'export NVM_DIR="${NVM_DIR:-${XDG_CONFIG_HOME:+$XDG_CONFIG_HOME/nvm}}"; ' +
  'export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; '

const ENSURE_NODE =
  'command -v npm >/dev/null 2>&1 || ' +
  `{ ${NVM_DIR_DEFAULT}export NVM_SOURCE="\${NVM_SOURCE:-${NVM_SOURCE_MIRROR}}" ` +
  `NVM_NODEJS_ORG_MIRROR="\${NVM_NODEJS_ORG_MIRROR:-${NODE_DIST_MIRROR}}"; ` +
  `[ -s "$NVM_DIR/nvm.sh" ] || curl -fsSL ${NVM_INSTALL_URL} | bash; ` +
  '. "$NVM_DIR/nvm.sh" && nvm install --lts && ' +
  // An interrupted install leaves the version's folder (so `nvm install` says "already installed")
  // with a truncated node and no npm link (tar adds links last): reinstall it once.
  '{ npm -v >/dev/null 2>&1 || { echo "Node.js install is incomplete; reinstalling it." >&2; ' +
  'nvm deactivate >/dev/null 2>&1; nvm uninstall --lts && nvm install --lts; }; }; }'

/** `command` unchanged, or for an npm global install, one that installs Node.js first if needed. */
export function withNodeForNpmInstall(command: string): string {
  if (!isApimesForkActive() || !NPM_GLOBAL_INSTALL.test(command)) {
    return command
  }
  return `bash -c '${ENSURE_NODE} && ${command}'`
}

// Goose ships Linux builds only as .tar.bz2 (download_cli.sh extracts with `tar -xjf`), and minimal
// Ubuntu desktops have no bzip2, so the install died at "bzip2: cannot exec". Install bzip2 with the
// system package manager first where it is missing; without a known one, the script's own error stays.
const BZIP2_INSTALLERS = [
  'download_cli.sh' // Goose
]

const ENSURE_BZIP2 =
  'command -v bzip2 >/dev/null 2>&1 || ' +
  '{ if command -v apt-get >/dev/null 2>&1; then ' +
  'sudo apt-get install -y bzip2 || { sudo apt-get update && sudo apt-get install -y bzip2; }; ' +
  'elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y bzip2; ' +
  'elif command -v pacman >/dev/null 2>&1; then sudo pacman -S --noconfirm bzip2; ' +
  'elif command -v zypper >/dev/null 2>&1; then sudo zypper --non-interactive install bzip2; fi; }'

/** `command` unchanged, or on Linux for an installer that unpacks .tar.bz2, one that gets bzip2 first. */
export function withBzip2ForInstall(command: string, hostPlatform: string): string {
  if (
    !isApimesForkActive() ||
    hostPlatform !== 'linux' ||
    !BZIP2_INSTALLERS.some((name) => command.includes(name)) ||
    command.includes("'")
  ) {
    return command
  }
  return `bash -c '${ENSURE_BZIP2}; ${command}'`
}
