// Mes fork layer (docs/mes/FORK.md): the names APIMes Studio gives what it keeps on a machine
// outside its data folder (home folder, remote/WSL server folders), so it shares nothing with an
// installed Orca. Upstream suites run in upstream mode and keep Orca's names.
import { isMesForkActive } from './mes-fork-mode'

/** `~/<name>`: agent hooks, credentials, bots and other machine-wide state. */
export function orcaHomeDirName(): string {
  return isMesForkActive() ? '.apimes-studio' : '.orca'
}

/** `~/<name>`: the visible folder holding new workspaces and projects (`~/<name>/workspaces`). */
export function orcaUserDirName(): string {
  return isMesForkActive() ? 'apimes-studio' : 'orca'
}

/** `~/<name>` on SSH hosts: the relay and the managed server. */
export function orcaRemoteDirName(): string {
  return isMesForkActive() ? '.apimes-studio-remote' : '.orca-remote'
}

/** `~/.local/share/<name>` in WSL guests. */
export function orcaShareDirName(): string {
  return isMesForkActive() ? 'apimes-studio' : 'orca'
}

/** `$XDG_DATA_HOME/<name>`: the orcad data root when XDG is set. */
export function orcaXdgDataDirName(): string {
  return isMesForkActive() ? 'APIMes Studio' : 'Orca'
}

/** The name as a RegExp fragment. */
export function escapeForRegExp(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The URL scheme the OS routes to this app (`<scheme>://bot/...`, `<scheme>://plugins/...`). */
export function orcaUrlScheme(): string {
  return isMesForkActive() ? 'apimes-studio' : 'orca'
}

/** A link's protocol is this app's own scheme; Orca's `orca:` links are not (nothing is shared). */
export function isOrcaUrlProtocol(protocol: string): boolean {
  return protocol === `${orcaUrlScheme()}:`
}

/** Prefix of this app's event names, storage keys, mail handles and git reflog messages. */
export function orcaIdPrefix(): string {
  return isMesForkActive() ? 'apimes:' : 'orca:'
}

/** Prefix of files, folders and services this app names on a machine (temp folders, systemd units). */
export function orcaNamePrefix(): string {
  return isMesForkActive() ? 'apimes-studio-' : 'orca-'
}

/** The shell command the CLI installer puts on PATH (/usr/local/bin, ~/.local/bin). Upstream
 *  uses `orca` (`orca-ide` on Linux, where GNOME's screen reader owns `orca`). */
export function cliInstallCommandName(platform: NodeJS.Platform): string {
  if (isMesForkActive()) {
    return 'apimes-studio'
  }
  return platform === 'linux' ? 'orca-ide' : 'orca'
}
