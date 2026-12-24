// Redirect detached candidate stdout to its version directory so readiness does not hold SSH open.
import type { OrcadLaunchEnvEntry } from './orcad-host-transport'
import {
  APIMES_DAEMON_LAUNCHER_FILENAME,
  APIMES_DAEMON_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/orcad-distribution/orcad-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { APIMES_DAEMON_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/orcad-server-launch-env'
import {
  assertPosixOrcadHost as assertPosixHost,
  APIMES_DAEMON_LOG_FILENAME,
  APIMES_DAEMON_PID_FILENAME,
  APIMES_DAEMON_LAUNCH_MACHINE_COMMAND,
  APIMES_DAEMON_PID_MACHINE_FILENAME,
  APIMES_DAEMON_READINESS_FILENAME,
  APIMES_DAEMON_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './orcad-remote-host-support'
import * as pidMarker from './orcad-remote-pid-marker'
import { buildCompactSlotLaunchGuard } from './orcad-cross-ns-probe'
import type { ServeReadiness } from '../../server/serve-readiness'
import { selectOrcadSlotRuntimeCommand } from './orcad-remote-runtime'
import { APIMES_DAEMON_STOP_REQUEST_FILENAME } from '../../../shared/remote-runtime/orcad-lifecycle/orcad-stop-request'
import { orcadWindowsSlotOpCommand } from './orcad-remote-windows-node'
import {
  captureOrcadLaunchSshSessionCommand,
  recordsOrcadLaunchSshSession,
  writeOrcadLaunchSshSessionCommand
} from './orcad-launch-ssh-session'
import { orcadLaunchSshAuthSockParts, type PreparedLaunchSshAuthSock } from './orcad-ssh-auth-sock'
import {
  APIMES_DAEMON_E2E_IDLE_TIMEOUT_ENV,
  readOrcadE2EIdleTimeoutMs
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-idle-exit'
import { APIMES_DAEMON_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/orcad-managed-launch-env'

export type OrcadLaunchSpec = {
  remoteInstallDir: string
  nodePath: string
  fullVersion: string
  /** Shared across versions; rollback requires a snapshot. */
  userDataDir: string
  bindHost: string
  port: number
  /** Shared activation fence; managed SSH launches may idle out. */
  activationRoot: string
}

/** Older orcad versions ignore these launch variables. */
export function orcadManagedLaunchEnv(
  spec: OrcadLaunchSpec,
  env: NodeJS.ProcessEnv = process.env
): [string, string][] {
  const e2eTimeout = readOrcadE2EIdleTimeoutMs(env)
  return [
    [APIMES_DAEMON_MANAGED_ACTIVATION_ROOT_ENV, spec.activationRoot],
    ...(e2eTimeout === null
      ? []
      : [[APIMES_DAEMON_E2E_IDLE_TIMEOUT_ENV, String(e2eTimeout)] satisfies [string, string]])
  ]
}

/** WSL without systemd kills nohup children with wsl.exe --exec; use a separate session. */
export type OrcadLaunchDetach = 'nohup' | 'setsid'

/** Halving V8's 16 MB semi-spaces saves ~30 MB idle RSS; a CLI flag because the heap cannot be resized later. */
export const APIMES_DAEMON_RUNTIME_V8_FLAGS = '--max-semi-space-size=8'

/** Pass bind explicitly so launch policy cannot change with installed-version defaults. */
export function orcadLaunchCommand(
  host: RemoteHostPlatform,
  spec: OrcadLaunchSpec,
  detach: OrcadLaunchDetach = 'nohup',
  hostEnv: readonly OrcadLaunchEnvEntry[] = [],
  options: { preparedSshAuthSock?: PreparedLaunchSshAuthSock | null } = {}
): string {
  assertPosixHost(host)
  const authSock = orcadLaunchSshAuthSockParts(options.preparedSshAuthSock)
  // Relative artifact paths + single shell variables ($apimes_studio_sd/$apimes_studio_ud) keep long paths O(1) inside WSL command budgets.
  const dir = '"$apimes_studio_sd"'
  const readiness = quotePosixShell(APIMES_DAEMON_READINESS_FILENAME)
  const log = quotePosixShell(APIMES_DAEMON_LOG_FILENAME)
  const pidFile = '"$apimes_studio_pid"'
  const entry = `"$apimes_studio_sd/${APIMES_DAEMON_LAUNCHER_FILENAME}"`
  const standalone = `"$apimes_studio_sd/${APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE}"`
  const baseDir = remoteDirname(spec.remoteInstallDir, host)
  // Tighten only the managed root, never an unrelated custom-slot parent.
  const privateDirs = [
    ...(remoteBasename(baseDir, host) === RELAY_REMOTE_DIR ? [quotePosixShell(baseDir)] : []),
    dir
  ]
  // Capture in the launching shell; detached subshell variables do not return here.
  const recordSession = detach === 'nohup' && recordsOrcadLaunchSshSession(host)
  const launchEnv = [
    `APIMES_STUDIO_VERSION=${quotePosixShell(spec.fullVersion)}`,
    'APIMES_STUDIO_USER_DATA="$apimes_studio_ud"',
    ...orcadManagedLaunchEnv(spec).map(([name, value]) => `${name}=${quotePosixShell(value)}`)
  ]
  const selectRt = selectOrcadSlotRuntimeCommand(host, spec.remoteInstallDir, spec.nodePath, {
    dirVar: 'apimes_studio_sd'
  })
  return [
    `apimes_studio_sd=${quotePosixShell(spec.remoteInstallDir.replace(/\/+$/, '') || '/')}; apimes_studio_ud=${quotePosixShell(spec.userDataDir.replace(/\/+$/, '') || '/')}; apimes_studio_pid="$apimes_studio_sd/${APIMES_DAEMON_PID_FILENAME}"; apimes_studio_pick_rt() { ${selectRt}; }; apimes_studio_launch_fail() { printf '%s\\n' "$1" >&2; exit 1; };`,
    buildCompactSlotLaunchGuard(host, spec),
    `apimes_studio_wait_exec() { ${pidMarker.posixWaitForSlotExecCommand('"$1"')} }; { chmod 700 ${privateDirs.join(' ')} 2>/dev/null || :; } && cd ${dir} && apimes_studio_pick_rt &&`,
    `if [ -x ${standalone} ]; then apimes_studio_launch_entry=; apimes_studio_launch_v8_flags=; else apimes_studio_launch_entry=${entry}; apimes_studio_launch_v8_flags=${quotePosixShell(APIMES_DAEMON_RUNTIME_V8_FLAGS)}; fi &&`,
    '{ apimes_studio_lock_claim "$apimes_studio_ldir" || apimes_studio_guard_abort M3; } &&',
    // Atomically stage and replace boot ownership markers before truncating readiness or spawning, restoring original data-root marker on failure.
    '{ if [ -n "$apimes_studio_lboot" ]; then apimes_studio_dbt="$apimes_studio_data_boot.tmp.$$"; apimes_studio_pbt="$apimes_studio_pid-boot.tmp.$$"; apimes_studio_dbb="$apimes_studio_data_boot.bak.$$"; ' +
      'apimes_studio_we=$( { mkdir -p "$apimes_studio_ud" && { [ ! -d "$apimes_studio_data_boot" ] || { echo "$apimes_studio_data_boot is a directory"; false; }; } && { [ ! -d "$apimes_studio_pid-boot" ] || { echo "$apimes_studio_pid-boot is a directory"; false; }; } && { [ ! -e "$apimes_studio_data_boot" ] || ln "$apimes_studio_data_boot" "$apimes_studio_dbb" || cp -p "$apimes_studio_data_boot" "$apimes_studio_dbb"; } && ' +
      'printf "%s\\n" "$apimes_studio_lboot" > "$apimes_studio_dbt" && printf "%s\\n%s\\n%s\\n" "$apimes_studio_lboot" "$apimes_studio_lmid" "${apimes_studio_flk:+pre:$apimes_studio_flk}" > "$apimes_studio_pbt" && ' +
      'command mv -f "$apimes_studio_dbt" "$apimes_studio_data_boot" && ' +
      '{ { command mv -f "$apimes_studio_pbt" "$apimes_studio_pid-boot" && { rm -f "$apimes_studio_dbb" || :; }; } || { if [ -e "$apimes_studio_dbb" ]; then command mv -f "$apimes_studio_dbb" "$apimes_studio_data_boot"; else rm -f "$apimes_studio_data_boot"; fi; false; }; }; } 2>&1 ); ' +
      'else apimes_studio_we=$(rm -f "$apimes_studio_pid-boot" "$apimes_studio_data_boot" 2>&1); fi || ' +
      'apimes_studio_launch_fail "could not write launch markers under $apimes_studio_ud or $apimes_studio_sd: ${apimes_studio_we:-unknown error}"; } &&',
    `{ apimes_studio_we=$( { : > ${readiness}; } 2>&1 ) || apimes_studio_launch_fail "could not write $apimes_studio_sd/${APIMES_DAEMON_READINESS_FILENAME}: \${apimes_studio_we:-unknown error}"; } && chmod 600 ${readiness} && { chmod 600 ${pidFile} ${log} 2>/dev/null || :; } && rm -f ${quotePosixShell(APIMES_DAEMON_STOP_REQUEST_FILENAME)} || exit 1;`,
    // Record the launching machine right before spawning; absent boot_id on macOS leaves it empty.
    `{ ${APIMES_DAEMON_LAUNCH_MACHINE_COMMAND};}>"$apimes_studio_pid${APIMES_DAEMON_PID_MACHINE_FILENAME.slice(APIMES_DAEMON_PID_FILENAME.length)}" 2>/dev/null;`,
    ...(recordSession ? [captureOrcadLaunchSshSessionCommand()] : []),
    ...authSock.sync,
    // A failed write must not leave the previous run's PID to be judged instead (#51014). Not in the
    // && chain: nohup backgrounds that whole chain, where this would race the PID write below.
    `rm -f ${pidFile};`,
    ...(detach === 'setsid'
      ? setsidLaunchTail(spec, readiness, log, pidFile, launchEnv, hostEnv)
      : [
          // Open redirects under 077 before restoring daemon login umask; child clears pre:flock while holding FD 9, then closes FD 9 before exec.
          `{ trap - EXIT INT TERM && apimes_studio_fin_boot && exec 9>&- && umask "$apimes_studio_login_umask" && ${PRESERVE_STRIPPED_BUN_CA_POLICY_SH} && unset BUN_BE_BUN BUN_OPTIONS &&`,
          ...authSock.exportEnv,
          ...launchEnv,
          // exec keeps $! equal to runtime PID; in-place launcher loading also preserves older clients’ argv checks.
          'exec nohup "$apimes_studio_runtime" $apimes_studio_runtime_flags $apimes_studio_launch_v8_flags ${apimes_studio_launch_entry:+"$apimes_studio_launch_entry"}',
          `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)};`,
          `} > ${readiness} 2>> ${log} < /dev/null & apimes_studio_bg=$!; printf "%s\\n%s\\n" ${pidMarker.APIMES_DAEMON_LAUNCH_SPAWNED_MARKER} "$apimes_studio_bg";`,
          `if ${pidMarker.writeOrcadPidAtomicallyCommand('"$apimes_studio_bg"', '$apimes_studio_pid')}; then {`,
          'apimes_studio_wait_exec "$apimes_studio_bg";',
          ...(recordSession
            ? [`${writeOrcadLaunchSshSessionCommand(host, spec.userDataDir)} &&`]
            : []),
          `cat ${pidFile}; }; else apimes_studio_wait_exec "$apimes_studio_bg"; false; fi`
        ])
  ].join(' ')
}

// Any stripped BUN_OPTIONS sets the boolean skip signal without shell flag matching.
const PRESERVE_STRIPPED_BUN_CA_POLICY_SH =
  '{ [ -z "${BUN_OPTIONS:-}" ] || export APIMES_STUDIO_OS_CA_POLICY_SET=1; }'

/** setsid -f exits its parent, so the exec child records $$; BusyBox uses background setsid without -f. */
function setsidLaunchTail(
  spec: OrcadLaunchSpec,
  readiness: string,
  log: string,
  pidFile: string,
  launchEnv: readonly string[],
  hostEnv: readonly OrcadLaunchEnvEntry[]
): string[] {
  return [
    'apimes_studio_attempt="$(date +%s).$$"; apimes_studio_ticket="$apimes_studio_llock.ticket.$apimes_studio_attempt"; apimes_studio_spid="$apimes_studio_llock.spid.$apimes_studio_attempt"; rm -f "$apimes_studio_spid" "$apimes_studio_spid.tmp" 2>/dev/null; : > "$apimes_studio_ticket" || exit 1;',
    ...launchEnv,
    // Only WSL setsid launches receive this marker.
    `${APIMES_DAEMON_WSL_HOST_ENV}=1`,
    ...hostEnv.map(launchEnvAssignment),
    'sh -c \'apimes_studio_detach() { if setsid -f true >/dev/null 2>&1; then setsid -f "$@"; ' +
      'else setsid "$@" & fi; }; apimes_studio_detach "$@"\' orcad-detach',
    // Detached child writes its PID, finalizes .apimes-studiod-pid-boot while still holding FD 9, then closes FD 9 before exec.
    'sh -c \'[ -e "$3" ] || exit 1; echo $$ > "$1.tmp" && mv -f "$1.tmp" "$1" && [ -e "$3" ] && ' +
      '{ [ -z "$4" ] || [ "$6" != flock ] || { printf "%s\\n%s\\n" "$4" "$5" > "$7.tmp.$$" 2>/dev/null && command mv -f "$7.tmp.$$" "$7" 2>/dev/null || { rm -f "$7.tmp.$$" 2>/dev/null; false; }; }; } && ' +
      'exec 9>&- && umask "$2" && shift 7 && ' +
      `${PRESERVE_STRIPPED_BUN_CA_POLICY_SH} && unset BUN_BE_BUN BUN_OPTIONS && exec "$@"' apimes-studiod-launch "$apimes_studio_spid"`,
    '"$apimes_studio_login_umask" "$apimes_studio_ticket" "$apimes_studio_lboot" "$apimes_studio_lmid" "$apimes_studio_flk" "$apimes_studio_pid-boot" "$apimes_studio_runtime" $apimes_studio_runtime_flags $apimes_studio_launch_v8_flags ${apimes_studio_launch_entry:+"$apimes_studio_launch_entry"}',
    `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)} > ${readiness} 2>> ${log} < /dev/null && { printf "%s\\n" ${pidMarker.APIMES_DAEMON_LAUNCH_SPAWNED_MARKER};`,
    'apimes_studio_send=$(($(date +%s) + 5)); while [ ! -s "$apimes_studio_spid" ] && [ "$(date +%s)" -lt "$apimes_studio_send" ]; do apimes_studio_wstep; done; ' +
      'if [ ! -s "$apimes_studio_spid" ]; then rm -f "$apimes_studio_ticket" 2>/dev/null; sleep 0.05 2>/dev/null || :; ' +
      'apimes_studio_bg=$(cat "$apimes_studio_spid" 2>/dev/null); rm -f "$apimes_studio_spid" 2>/dev/null; ' +
      `case "$apimes_studio_bg" in "" | *[!0-9]* ) ;; * ) printf "%s\\n%s\\n" ${pidMarker.APIMES_DAEMON_LAUNCH_SPAWNED_MARKER} "$apimes_studio_bg"; apimes_studio_wait_exec "$apimes_studio_bg" ;; esac; false; ` +
      'else apimes_studio_bg=$(cat "$apimes_studio_spid" 2>/dev/null); rm -f "$apimes_studio_spid" 2>/dev/null; ' +
      `case "$apimes_studio_bg" in "" | *[!0-9]* ) rm -f "$apimes_studio_ticket" 2>/dev/null; false;; ` +
      `* ) printf "%s\\n%s\\n" ${pidMarker.APIMES_DAEMON_LAUNCH_SPAWNED_MARKER} "$apimes_studio_bg"; if ${pidMarker.writeOrcadPidAtomicallyCommand('"$apimes_studio_bg"', '$apimes_studio_pid')}; then apimes_studio_wait_exec "$apimes_studio_bg" && { rm -f "$apimes_studio_ticket" 2>/dev/null; cat ${pidFile}; }; ` +
      'else apimes_studio_wait_exec "$apimes_studio_bg"; rm -f "$apimes_studio_ticket" 2>/dev/null; false; fi;; esac; fi; }'
  ]
}

function launchEnvAssignment([name, value, mode]: OrcadLaunchEnvEntry): string {
  if (mode !== 'keep-existing') {
    return `${assertEnvName(name)}=${quotePosixShell(value)}`
  }
  // Inside "${NAME:-default}" quotes are literal, so only quote-free defaults are expressible.
  if (!/^[A-Za-z0-9._=:,/-]+$/.test(value)) {
    throw new Error(`apimes_studio_launch_env_default_invalid:${name}`)
  }
  return `${assertEnvName(name)}="\${${name}:-${value}}"`
}

function assertEnvName(name: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`apimes_studio_launch_env_name_invalid:${name}`)
  }
  return name
}

export function readOrcadReadinessCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  assertPosixHost(host)
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_READINESS_FILENAME)
  )
  return `head -c ${APIMES_DAEMON_READINESS_MAX_BYTES + 1} ${readiness} 2>/dev/null || true`
}

/** LIVE/DEAD/UNKNOWN distinguish proven state from missing/denied identity probes.
 * No PID or readiness file means NEVER_LAUNCHED, which also proves this slot has no process. */
export function orcadLivenessProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return orcadWindowsSlotOpCommand(host, remoteInstallDir, 'liveness', [remoteInstallDir])
  }
  const pidFile = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_PID_FILENAME)
  )
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_READINESS_FILENAME)
  )
  const launcher = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixProcessArgsShellFunction(),
    // PID reuse needs argv identity; absent ps leaves conservative liveness checks to decide.
    `apimes_studio_launcher=${launcher}; apimes_studio_server=${server}; apimes_studio_standalone=${standalone};`,
    // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
    // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
    // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
    'apimes_studio_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
      'args=$(apimes_studio_args "$1") && [ -n "$args" ] && ' +
      'case "$args" in *"$apimes_studio_launcher"* | *"$apimes_studio_server"* | *"$apimes_studio_standalone --json"*) return 1;; *) return 0;; esac; };',
    pidMarker.posixSlotProcessScanShellFunction(),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in',
    `"" ) if [ -e ${pidFile} ] || [ -e ${readiness} ]; then apimes_studio_unnamed; else echo ${APIMES_DAEMON_NEVER_LAUNCHED}; fi;;`,
    '*[!0-9]* ) apimes_studio_unnamed;;',
    '* ) if apimes_studio_reused "$pid"; then echo DEAD; elif apimes_studio_alive "$pid"; then echo LIVE; else echo DEAD; fi;;',
    'esac'
  ].join(' ')
}

export const APIMES_DAEMON_NEVER_LAUNCHED = 'NEVER_LAUNCHED'

export type OrcadLiveness = 'LIVE' | 'DEAD' | 'UNKNOWN' | typeof APIMES_DAEMON_NEVER_LAUNCHED

export function parseOrcadLiveness(output: string): OrcadLiveness {
  const value = output.trim().split('\n').pop()?.trim()
  return value === 'LIVE' || value === 'DEAD' || value === APIMES_DAEMON_NEVER_LAUNCHED
    ? value
    : 'UNKNOWN'
}

/** Only DEAD/NEVER_LAUNCHED permit lifecycle changes; UNKNOWN proves nothing. */
export function orcadLivenessProvenExited(liveness: OrcadLiveness): boolean {
  return liveness === 'DEAD' || liveness === APIMES_DAEMON_NEVER_LAUNCHED
}

export function orcadLivenessAnswerBlocksGc(output: string): boolean {
  return orcadLivenessBlocksGc(parseOrcadLiveness(output))
}

export function orcadLivenessBlocksGc(liveness: OrcadLiveness): boolean {
  return !orcadLivenessProvenExited(liveness)
}

export type OrcadReadinessParse =
  | { state: 'ready'; readiness: ServeReadiness }
  | { state: 'pending' }
  | { state: 'malformed'; reason: string }

/** Treat an unfinished last line as pending; polling can race a candidate stdout append. */
export function parseOrcadReadinessOutput(raw: string): OrcadReadinessParse {
  if (Buffer.byteLength(raw, 'utf8') > APIMES_DAEMON_READINESS_MAX_BYTES) {
    return { state: 'malformed', reason: 'readiness payload exceeds the 256 KiB limit' }
  }
  const lines = raw.split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      // Only an unterminated last line can recover from a partial write.
      return index === lines.length - 1
        ? { state: 'pending' }
        : { state: 'malformed', reason: 'readiness line is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue
    }
    const payload = parsed as { type?: unknown }
    if (payload.type !== 'orca_server_ready') {
      return {
        state: 'malformed',
        reason: `expected an orca_server_ready line, got type=${JSON.stringify(payload.type)}`
      }
    }
    return { state: 'ready', readiness: toServeReadiness(payload as Record<string, unknown>) }
  }
  return { state: 'pending' }
}

function toServeReadiness(payload: Record<string, unknown>): ServeReadiness {
  return {
    runtimeId: typeof payload.runtimeId === 'string' ? payload.runtimeId : '',
    boundEndpoint: typeof payload.boundEndpoint === 'string' ? payload.boundEndpoint : null,
    advertisedEndpoint:
      typeof payload.advertisedEndpoint === 'string' ? payload.advertisedEndpoint : null,
    managedWslCliReconciliation:
      payload.managedWslCliReconciliation === 'pending' ||
      payload.managedWslCliReconciliation === 'failed'
        ? payload.managedWslCliReconciliation
        : 'settled',
    pairing: payload.pairing as ServeReadiness['pairing'],
    ...(payload.health ? { health: payload.health as ServeReadiness['health'] } : {})
  }
}
