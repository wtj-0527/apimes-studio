/** macOS pins Local Network attribution at spawn: SSH-launched terminals can lose LAN access after sshd-session exits (#25934; Apple TN3179). Record the nearest session plus start time and matching slot PID; preserve earlier attribution while a live terminal daemon survives orcad restarts. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { APIMES_DAEMON_PID_FILENAME } from './orcad-remote-host-support'

export const APIMES_DAEMON_LAUNCH_SSH_SESSION_FILENAME = '.apimes-studiod-launch-ssh-session'

const LOCAL_NETWORK_PRIVACY_MAJOR = 15
// Bounds the ancestor walk; real chains are a few processes deep.
const MAX_ANCESTOR_DEPTH = 32

export function recordsOrcadLaunchSshSession(host: RemoteHostPlatform): boolean {
  return host.os === 'darwin'
}

/** Choose the nearest sshd ancestor, which exits with this session; a listener farther up would remain alive. */
export function orcadSshSessionAncestorShellFunction(): string {
  return (
    'apimes_studio_ssh_session() { apimes_studio_sp=$1; apimes_studio_si=0; ' +
    `while [ "$apimes_studio_si" -lt ${MAX_ANCESTOR_DEPTH} ]; do ` +
    'case "$apimes_studio_sp" in "" | *[!0-9]* | 0 | 1) return 1;; esac; ' +
    'apimes_studio_sc=$(ps -o comm= -p "$apimes_studio_sp" 2>/dev/null) || return 1; ' +
    'case "${apimes_studio_sc##*/}" in sshd*) ' +
    'apimes_studio_ss=$(ps -o lstart= -p "$apimes_studio_sp" 2>/dev/null) || return 1; ' +
    // Why unquoted: normalizes lstart's padding so a later read compares equal.
    'echo "$apimes_studio_sp" $apimes_studio_ss; return 0;; esac; ' +
    'apimes_studio_sp=$(ps -o ppid= -p "$apimes_studio_sp" 2>/dev/null | tr -d " "); ' +
    'apimes_studio_si=$((apimes_studio_si + 1)); done; return 1; };'
  )
}

/** Capture before detach without failing launch. */
export function captureOrcadLaunchSshSessionCommand(): string {
  return (
    `${orcadSshSessionAncestorShellFunction()} ` +
    'apimes_studio_session=$(apimes_studio_ssh_session "$$" 2>/dev/null) || apimes_studio_session=;'
  )
}

function recordPath(host: RemoteHostPlatform, userDataDir: string): string {
  return quotePosixShell(
    joinRemotePath(host, userDataDir, APIMES_DAEMON_LAUNCH_SSH_SESSION_FILENAME)
  )
}

/** Return 0 for this root's live daemon, 1 for absence, 2 for unreadable argv; PID files alone may name recycled processes. */
function liveDaemonShellFunction(host: RemoteHostPlatform, userDataDir: string): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return (
    `apimes_studio_daemon_live() { apimes_studio_ddir=${daemonDir}; for apimes_studio_df in "$apimes_studio_ddir"/daemon-v*.pid; do ` +
    '[ -f "$apimes_studio_df" ] || continue; ' +
    'apimes_studio_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$apimes_studio_df" | head -n 1); ' +
    '[ -n "$apimes_studio_dp" ] || continue; ' +
    'kill -0 "$apimes_studio_dp" 2>/dev/null || continue; ' +
    'apimes_studio_da=$(ps -o args= -p "$apimes_studio_dp" 2>/dev/null); [ -n "$apimes_studio_da" ] || return 2; ' +
    'case "$apimes_studio_da" in *daemon-entry*"$apimes_studio_ddir"* | *"$apimes_studio_ddir"*daemon-entry*) return 0;; esac; ' +
    'done; return 1; };'
  )
}

/** After recording $!, preserve the live daemon's earlier session; otherwise record this launch's session. */
export function writeOrcadLaunchSshSessionCommand(
  host: RemoteHostPlatform,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  return (
    // First-deploy detach may run before orcad creates its data root.
    `{ apimes_studio_bg=$!; ( umask 077; mkdir -p ${quotePosixShell(userDataDir)} ); ` +
    `${liveDaemonShellFunction(host, userDataDir)} ` +
    'apimes_studio_daemon_live; apimes_studio_dl=$?; ' +
    'if [ "$apimes_studio_dl" = 0 ]; then ' +
    `apimes_studio_prev=$(cat ${file}); rm -f ${file}; set -- $apimes_studio_prev; ` +
    `[ "$#" -lt 3 ] || { shift; ( umask 077; echo "$apimes_studio_bg" "$@" > ${file} ); }; ` +
    // Unreadable daemon identity leaves attribution unknown, never assigned to this launch.
    `elif [ "$apimes_studio_dl" = 2 ]; then rm -f ${file}; ` +
    `else rm -f ${file}; [ -z "$apimes_studio_session" ] || ` +
    `( umask 077; echo "$apimes_studio_bg" $apimes_studio_session > ${file} ); fi; :; } 2>/dev/null`
  )
}

export function orcadLaunchSshSessionProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  const pidFile = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_PID_FILENAME)
  )
  return [
    'apimes_studio_mac=$(sw_vers -productVersion 2>/dev/null) || { echo NOT_APPLICABLE; exit 0; };',
    'apimes_studio_major=${apimes_studio_mac%%.*};',
    'case "$apimes_studio_major" in "" | *[!0-9]*) echo UNVERIFIABLE; exit 0;; esac;',
    `[ "$apimes_studio_major" -ge ${LOCAL_NETWORK_PRIVACY_MAJOR} ] || { echo NOT_APPLICABLE; exit 0; };`,
    `apimes_studio_rec=$(cat ${file} 2>/dev/null) || { echo NOT_RECORDED; exit 0; };`,
    `apimes_studio_pid=$(cat ${pidFile} 2>/dev/null);`,
    'set -- $apimes_studio_rec;',
    'case "$1:$2" in *[!0-9:]* | :* | *:) echo NOT_RECORDED; exit 0;; esac;',
    '[ "$1" = "$apimes_studio_pid" ] || { echo NOT_RECORDED; exit 0; };',
    'apimes_studio_sshd=$2; shift 2; apimes_studio_want=$*;',
    // A ps that can't list this shell can't prove another process absent.
    'ps -o pid= -p "$$" >/dev/null 2>&1 || { echo UNVERIFIABLE; exit 0; };',
    'apimes_studio_now=$(ps -o lstart= -p "$apimes_studio_sshd" 2>/dev/null); apimes_studio_now=$(echo $apimes_studio_now);',
    // A reused PID with another start time is a different process: the session is gone.
    'if [ -z "$apimes_studio_now" ] || [ "$apimes_studio_now" != "$apimes_studio_want" ]; then echo EXITED; else echo LIVE; fi'
  ].join(' ')
}

/** `not-recorded` covers older launches and clients: the condition is unknown, never assumed. */
export type OrcadLaunchSshSession =
  | 'live'
  | 'exited'
  | 'unverifiable'
  | 'not-recorded'
  | 'not-applicable'

export function parseOrcadLaunchSshSession(output: string): OrcadLaunchSshSession {
  switch (output.trim().split('\n').pop()?.trim() ?? '') {
    case 'LIVE':
      return 'live'
    case 'EXITED':
      return 'exited'
    case 'NOT_RECORDED':
      return 'not-recorded'
    case 'NOT_APPLICABLE':
      return 'not-applicable'
    default:
      return 'unverifiable'
  }
}
