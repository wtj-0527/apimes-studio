/** Names and stops a slot's server that never became ready, so no readiness message can vouch for its PID. POSIX hosts only. */
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  assertPosixOrcadHost,
  APIMES_DAEMON_PID_FILENAME,
  APIMES_DAEMON_READINESS_FILENAME,
  APIMES_DAEMON_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction
} from './orcad-remote-host-support'
import { posixSlotServerIdentityShell } from './orcad-remote-process-control'

/** A PID alone can be reused; with its start time it names one process. */
export type OrcadSlotProcess = { pid: number; startedAt: string }

type SlotServer = { host: RemoteHostPlatform; remoteInstallDir: string; nodePath: string }

// Linux counts from boot, so a clock change cannot age a process there; macOS has only wall-clock times.
const STARTED_FUNCTION =
  'apimes_studio_started() { if apimes_studio_ps=$(cat "/proc/$1/stat" 2>/dev/null); then apimes_studio_ps=${apimes_studio_ps##*") "}; set -- $apimes_studio_ps; echo "${20}"; ' +
  'else set -- $(TZ=UTC0 LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null); echo "$*"; fi; };'

/** Prints `<pid>`, its start time and its age (either may be empty), or nothing unless the PID file names this slot's live server. */
export function orcadSlotProcessCommand(slot: SlotServer): string {
  assertPosixOrcadHost(slot.host)
  const pidFile = quotePosixShell(
    joinRemotePath(slot.host, slot.remoteInstallDir, APIMES_DAEMON_PID_FILENAME)
  )
  return [
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in "" | 0* | 1 | *[!0-9]* ) exit 0;; esac;',
    posixSlotServerIdentityShell(slot.host, slot.remoteInstallDir, slot.nodePath),
    STARTED_FUNCTION,
    'apimes_studio_ma=$(apimes_studio_args "$pid") && apimes_studio_matches_args "$apimes_studio_ma" || exit 0;',
    'apimes_studio_s=$(apimes_studio_started "$pid"); echo "$pid"; echo "$apimes_studio_s";',
    'if read -r apimes_studio_up apimes_studio_rest 2>/dev/null < /proc/uptime; then',
    'apimes_studio_hz=$(getconf CLK_TCK 2>/dev/null) || apimes_studio_hz=100;',
    'case "$apimes_studio_s" in "" | *[!0-9]*) ;; *) echo "$((${apimes_studio_up%%.*} - apimes_studio_s / apimes_studio_hz))";; esac;',
    'else ps -o etime= -p "$pid" 2>/dev/null; fi; exit 0'
  ].join(' ')
}

export function parseOrcadSlotProcess(
  output: string
): { process: OrcadSlotProcess; ageSeconds: number | null } | null {
  const [pid = '', startedAt = '', age = ''] = output.split('\n').map((line) => line.trim())
  if (!/^[1-9]\d*$/u.test(pid) || !startedAt) {
    return null
  }
  // Seconds, or ps's [[days-]hours:]minutes:seconds.
  const ageSeconds = /^(?:(?:\d+-)?\d+:)?(?:\d+:)?\d+$/u.test(age)
    ? age
        .split(/[-:]/u)
        .toReversed()
        .reduce((sum, part, index) => sum + Number(part) * [1, 60, 3600, 86_400][index], 0)
    : null
  return { process: { pid: Number(pid), startedAt }, ageSeconds }
}

/** Signals only that process, and only while it still runs this slot's server, is not paused and never became ready. */
export function stopNeverReadyOrcadCommand(
  slot: SlotServer,
  target: OrcadSlotProcess,
  signal: 'TERM' | 'KILL',
  waitSeconds: number
): string {
  assertPosixOrcadHost(slot.host)
  const readiness = quotePosixShell(
    joinRemotePath(slot.host, slot.remoteInstallDir, APIMES_DAEMON_READINESS_FILENAME)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixSlotServerIdentityShell(slot.host, slot.remoteInstallDir, slot.nodePath),
    STARTED_FUNCTION,
    `pid=${String(target.pid)};`,
    'apimes_studio_alive "$pid" || { echo ALREADY_EXITED; exit 0; };',
    'case "$apimes_studio_stat" in "" | [Tt]*) echo UNKNOWN; exit 0;; esac;',
    'apimes_studio_ma=$(apimes_studio_args "$pid") && apimes_studio_matches_args "$apimes_studio_ma" || { echo UNKNOWN; exit 0; };',
    `[ "$(apimes_studio_started "$pid")" = ${quotePosixShell(target.startedAt)} ] || { echo UNKNOWN; exit 0; };`,
    // Last, so a server that became ready meanwhile is never signalled.
    `if head -c ${String(APIMES_DAEMON_READINESS_MAX_BYTES)} ${readiness} 2>/dev/null | grep -q orca_server_ready; then echo UNKNOWN; exit 0; fi;`,
    `kill -${signal} "$pid" 2>/dev/null || { echo SIGNAL_FAILED; exit 0; };`,
    'echo SIGNALED;',
    `apimes_studio_gone() { apimes_studio_alive "$pid" || { echo ${signal === 'KILL' ? 'KILLED' : 'STOPPED'}; exit 0; }; };`,
    `i=0; while [ "$i" -lt ${String(waitSeconds)} ]; do apimes_studio_gone; sleep 1; i=$((i + 1)); done; apimes_studio_gone;`,
    'echo STILL_RUNNING'
  ].join(' ')
}
