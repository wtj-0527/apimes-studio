// Mes fork layer (docs/mes/FORK.md): the names APIMes Studio gives what it keeps on a machine
// outside its data folder (home folder, remote/WSL server folders), so it shares nothing with an
// installed Orca. Upstream suites run in upstream mode and keep Orca's names.
import { applyMesBrand } from './mes-brand'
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
  return isMesForkActive() ? '.apimes-studio-remote' : '.apimes-studio-remote'
}

/** `~/.local/share/<name>` in WSL guests. */
export function orcaShareDirName(): string {
  return isMesForkActive() ? 'apimes-studio' : 'orca'
}

/** `$XDG_DATA_HOME/<name>`: the orcad data root when XDG is set. */
export function orcaXdgDataDirName(): string {
  return isMesForkActive() ? 'APIMes Studio' : 'Orca'
}

/** `TERM_PROGRAM` in this app's terminals. */
export function terminalProgramName(): string {
  return isMesForkActive() ? 'APIMes-Studio' : 'Orca'
}

/** `refs/<name>/…`: the git refs this app keeps in a user's repositories (checkpoints, review heads). */
export function orcaRefNamespace(): string {
  return isMesForkActive() ? 'apimes-studio' : 'orca'
}

/** The name as a RegExp fragment. */
export function escapeForRegExp(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `pattern` with Orca's home folder (`\.orca` in its source) as this app's. */
export function withOrcaHomeDir(pattern: RegExp): RegExp {
  const home = escapeForRegExp(orcaHomeDirName())
  return new RegExp(pattern.source.replaceAll(String.raw`\.orca`, home), pattern.flags)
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
    return 'apimes'
  }
  return platform === 'linux' ? 'orca-ide' : 'orca'
}

/** A name the CLI goes by: the command (`orca`, `orca-ide` on Linux desktops, `orca.cmd`) and the
 *  launcher files that carry it (`bin/orca`, `bin/orca-ide`, `bin/orca.exe`). APIMes Studio's is
 *  `apimes` everywhere: it shares no name with Orca or GNOME's screen reader. The dev
 *  checkout's `orca-dev` and anything else pass through. */
export function cliCommandName(name: string): string {
  return isMesForkActive() ? name.replace(/^orca(?:-ide)?(?=$|\.)/, 'apimes') : name
}

/** The launcher in a server-only install's `bin/`: APIMes Studio's `apimes`, then Orca's
 *  `orca-ide`, which installs from before the rename carry. */
export function serverLauncherNames(): readonly string[] {
  const own = cliCommandName('orca-ide')
  return own === 'orca-ide' ? ['orca-ide'] : [own, 'orca-ide']
}

/** A file, folder or marker name this app writes into folders it shares with the user and their
 *  agents (`.cline/rules/orca.md`, `hooks/orca.json`, `# >>> orca-managed-… >>>`): `orca` in
 *  Orca's name becomes `apimes-studio`. */
export function orcaFileName(name: string): string {
  return isMesForkActive() ? name.replaceAll('orca', 'apimes-studio') : name
}

/** An Electron session partition, kept under the data folder's `Partitions/`
 *  (`persist:orca-browser` → `persist:apimes-studio-browser`). */
export function orcaPartitionName(name: string): string {
  return `persist:${orcaFileName(name)}`
}

/** The names to recognise as this app's own: its name first, then Orca's, which APIMes Studio
 *  builds before the rename wrote (so they are cleaned up, never left to run twice). */
export function orcaFileNames(name: string): readonly string[] {
  const own = orcaFileName(name)
  return own === name ? [name] : [own, name]
}

/** A marker line this app writes into a user's file (`# >>> orca-managed-… (managed by Orca) >>>`):
 *  its own text first, then Orca's, which builds before the rename wrote. */
export function orcaMarkerTexts(text: string): readonly string[] {
  const own = applyMesBrand(orcaFileName(text))
  return own === text ? [text] : [own, text]
}

/** An HTTP header or MIME type this app's processes and agent hooks exchange
 *  (`X-Orca-Agent-Hook-Token`, `application/x-orca-tab-id`): `orca` becomes `apimes-studio`. */
export function orcaHeaderName(name: string): string {
  return isMesForkActive()
    ? name
        .replace(/(^|[-/])orca(?=-)/, '$1apimes-studio')
        .replace(/(^|[-/])Orca(?=-)/, '$1APIMes-Studio')
    : name
}

/** A header to read: this app's name first, then Orca's, which hooks installed by builds before
 *  the rename still send until they are rewritten. */
export function orcaHeaderNames(name: string): readonly string[] {
  const own = orcaHeaderName(name)
  return own === name ? [name] : [own, name]
}

/** Folder inside a shared skill bundle or bot archive (`<name>/manifest.json`): APIMes Studio's
 *  `com.apimes.studio.<kind>-sharing`. Shares made before the rename carry Orca's
 *  `dev.orca.<kind>-sharing`, which stays readable (`sharingDirNames`). */
export function sharingDirName(kind: 'skill' | 'bot'): string {
  return isMesForkActive() ? `com.apimes.studio.${kind}-sharing` : `dev.orca.${kind}-sharing`
}

/** The sharing folders to accept: this app's, then Orca's. */
export function sharingDirNames(kind: 'skill' | 'bot'): readonly string[] {
  const own = sharingDirName(kind)
  const legacy = `dev.orca.${kind}-sharing`
  return own === legacy ? [own] : [own, legacy]
}
