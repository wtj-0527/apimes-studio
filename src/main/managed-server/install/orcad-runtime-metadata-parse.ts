import {
  findTransport,
  PRIMARY_RUNTIME_METADATA_FILE,
  type RuntimeMetadata
} from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import {
  APIMES_DAEMON_LAUNCHER_FILENAME,
  APIMES_DAEMON_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/orcad-distribution/orcad-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { APIMES_DAEMON_LOCK_FILE_NAME } from '../../orcad/instance-lock/orcad-instance-lock'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  APIMES_DAEMON_PID_FILENAME,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './orcad-remote-host-support'
import {
  APIMES_DAEMON_LAUNCH_REUSED_MARKER,
  posixLaunchBootIdentityAssignment,
  posixMachineIdAssignment,
  posixSlotServerArgsMatchShellFunction,
  writeOrcadPidAtomicallyCommand
} from './orcad-remote-pid-marker'
import { openPosixLockDescriptor } from './posix-lock-descriptor'

export const APIMES_DAEMON_RUNTIME_METADATA_MAX_BYTES = 64 * 1024

export function parseEndpointPort(
  endpoint: string | null | undefined,
  options: { websocketOnly?: boolean } = {}
): number | null {
  if (!endpoint) {
    return null
  }
  try {
    const url = new URL(endpoint)
    const isWs = url.protocol === 'ws:' || url.protocol === 'wss:'
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:'
    if (!isWs && (options.websocketOnly || !isHttp)) {
      return null
    }
    const port = url.port
      ? Number(url.port)
      : url.protocol === 'ws:' || url.protocol === 'http:'
        ? 80
        : 443
    return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
  } catch {
    return null
  }
}

function isTransportEntry(value: unknown): value is RuntimeMetadata['transports'][number] {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    'endpoint' in value &&
    typeof value.endpoint === 'string'
  )
}

function isRuntimeMetadataRecord(value: unknown): value is RuntimeMetadata {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  if (!('pid' in value) || typeof value.pid !== 'number') {
    return false
  }
  if ('transports' in value && value.transports !== undefined) {
    return Array.isArray(value.transports) && value.transports.every(isTransportEntry)
  }
  return 'transport' in value && isTransportEntry(value.transport)
}

/** Extracts a runtime's pid, runtimeId, and websocket port from `apimes-studio-runtime.json`. */
export function parseOrcadRuntimeMetadataEndpoint(
  raw: string,
  expectedRuntimeId?: string | null
): { pid: number; port: number; runtimeId: string | null } | null {
  if (!raw.trim() || Buffer.byteLength(raw, 'utf8') > APIMES_DAEMON_RUNTIME_METADATA_MAX_BYTES) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRuntimeMetadataRecord(parsed) || !Number.isSafeInteger(parsed.pid) || parsed.pid <= 0) {
    return null
  }
  const runtimeId =
    typeof parsed.runtimeId === 'string' && parsed.runtimeId ? parsed.runtimeId : null
  if (expectedRuntimeId && runtimeId !== expectedRuntimeId) {
    return null
  }
  const ws = findTransport(parsed, 'websocket')
  const port = parseEndpointPort(ws?.endpoint, { websocketOnly: true })
  return port === null ? null : { pid: parsed.pid, port, runtimeId }
}

export function parseLaunchMarkerPid(output: string, marker: string): number | null {
  const lines = output.split(/\r?\n/u).map((line) => line.trim())
  const idx = lines.lastIndexOf(marker)
  if (idx === -1) {
    return null
  }
  const next = lines[idx + 1] ?? ''
  if (!/^[1-9]\d*$/u.test(next)) {
    return null
  }
  const pid = Number(next)
  return Number.isSafeInteger(pid) ? pid : null
}

export function parseReusedIncumbentPid(output: string): number | null {
  return parseLaunchMarkerPid(output, APIMES_DAEMON_LAUNCH_REUSED_MARKER)
}

/** Shell fragment verifying that `apimes_studio_mm` (metadata mtime) and `orcad.lock` match the current incarnation of `pidExpr`. */
export function posixMetadataIncarnationCheckShell(
  host: RemoteHostPlatform,
  pidExpr: string,
  lockPath: string
): string {
  return host.os === 'darwin'
    ? `apimes_studio_ls=$(TZ=UTC LC_ALL=C ps -o lstart= -p ${pidExpr} 2>/dev/null | sed 's/^ *//; s/  */ /g'); ` +
        'apimes_studio_psec=$(TZ=UTC LC_ALL=C date -j -f "%a %b %e %T %Y" "$apimes_studio_ls" +%s 2>/dev/null); ' +
        'case "$apimes_studio_mm:$apimes_studio_psec" in [0-9]*:[0-9]*) [ "$apimes_studio_mm" -ge "$((apimes_studio_psec - 1))" ] || exit 0 ;; *) exit 0 ;; esac; ' +
        `if [ -e ${lockPath} ]; then apimes_studio_lkp=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ "$apimes_studio_lkp" = ${pidExpr} ] || exit 0; fi;`
    : 'apimes_studio_bt=$(while read -r apimes_studio_k apimes_studio_v _; do [ "$apimes_studio_k" = "btime" ] && { printf "%s" "$apimes_studio_v"; break; }; done < /proc/stat 2>/dev/null); ' +
        `apimes_studio_pt=$(apimes_studio_ps=$(cat "/proc/${pidExpr.replace(/^"|"$/gu, '')}/stat" 2>/dev/null) && printf "%s\\n" "\${apimes_studio_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ apimes_studio_p20 _ && printf "%s" "$apimes_studio_p20"; }); ` +
        'apimes_studio_hz=$(getconf CLK_TCK 2>/dev/null); case "$apimes_studio_hz" in "" | 0* | *[!0-9]*) apimes_studio_hz=100 ;; esac; ' +
        'case "$apimes_studio_mm:$apimes_studio_bt:$apimes_studio_pt" in [0-9]*:[0-9]*:[0-9]*) apimes_studio_psec=$((apimes_studio_bt + apimes_studio_pt / apimes_studio_hz)); [ "$apimes_studio_mm" -ge "$((apimes_studio_psec - 1))" ] || exit 0 ;; *) exit 0 ;; esac; ' +
        `if [ -e ${lockPath} ]; then ` +
        `apimes_studio_lkp=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ "$apimes_studio_lkp" = ${pidExpr} ] || exit 0; ` +
        `apimes_studio_lkt=$(sed -n 's/.*"linuxStartTicks"[[:space:]]*:[[:space:]]*"\\([0-9]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ -z "$apimes_studio_lkt" ] || [ "$apimes_studio_lkt" = "$apimes_studio_pt" ] || exit 0; ` +
        `apimes_studio_lkb=$(sed -n 's/.*"bootId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); apimes_studio_cb=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); [ -z "$apimes_studio_lkb" ] || { [ -n "$apimes_studio_cb" ] && [ "$apimes_studio_lkb" = "$apimes_studio_cb" ]; } || exit 0; ` +
        `apimes_studio_lkn=$(sed -n 's/.*"linuxPidNs"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); apimes_studio_cn=$(readlink /proc/self/ns/pid 2>/dev/null); apimes_studio_cn=\${apimes_studio_cn#*:}; [ -z "$apimes_studio_lkn" ] || { [ -n "$apimes_studio_cn" ] && [ "$apimes_studio_lkn" = "$apimes_studio_cn" ]; } || exit 0; fi;`
}

/** Reads `apimes-studio-runtime.json` only after proving `pid` is a live server for this slot and its current incarnation owns the metadata snapshot. */
export function posixLiveSlotMetadataCommand(input: {
  host: RemoteHostPlatform
  userDataDir: string
  remoteInstallDir: string
  pid: number
  legacyNodePath?: string
}): string {
  const metadataPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, PRIMARY_RUNTIME_METADATA_FILE)
  )
  const lockPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, APIMES_DAEMON_LOCK_FILE_NAME)
  )
  const launcher = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE)
  )
  const statStampExpr =
    input.host.os === 'darwin'
      ? `stat -f "%m:%i" ${metadataPath} 2>/dev/null`
      : `stat -c "%Y:%i" ${metadataPath} 2>/dev/null`
  const pid = String(input.pid)
  return [
    `[ -r ${metadataPath} ] || exit 0;`,
    `apimes_studio_st1=$(${statStampExpr}); [ -n "$apimes_studio_st1" ] || exit 0;`,
    `apimes_studio_raw=$(head -c ${APIMES_DAEMON_RUNTIME_METADATA_MAX_BYTES + 1} ${metadataPath} 2>/dev/null) || exit 0;`,
    `apimes_studio_st2=$(${statStampExpr}); [ "$apimes_studio_st1" = "$apimes_studio_st2" ] || exit 0;`,
    'apimes_studio_mm=${apimes_studio_st1%%:*};',
    posixProcessAliveShellFunction(),
    posixProcessArgsShellFunction(),
    `apimes_studio_launcher=${launcher}; apimes_studio_server=${server}; apimes_studio_standalone=${standalone}; apimes_studio_legacy_rt=${quotePosixShell(input.legacyNodePath ?? '')};`,
    posixSlotServerArgsMatchShellFunction(),
    `apimes_studio_alive ${pid} && apimes_studio_ma=$(apimes_studio_args ${pid}) && apimes_studio_matches_args "$apimes_studio_ma" || exit 0;`,
    posixMetadataIncarnationCheckShell(input.host, pid, lockPath),
    'printf "%s\\n" "$apimes_studio_raw"'
  ].join(' ')
}

/** Repairs a missing/stale `.apimes-studiod-pid` while holding the slot launch mutex and revalidating ownership. */
export function posixRepairVerifiedSlotPidCommand(input: {
  host: RemoteHostPlatform
  userDataDir: string
  remoteInstallDir: string
  pid: number
  runtimeId: string
  legacyNodePath?: string
}): string {
  const pidPath = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_PID_FILENAME)
  )
  const metadataPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, PRIMARY_RUNTIME_METADATA_FILE)
  )
  const lockBase = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, '.apimes-studiod-launch.lock')
  )
  const launcher = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE)
  )
  const pid = String(input.pid)
  return [
    `apimes_studio_pid=${pidPath}; apimes_studio_llock=${lockBase}; apimes_studio_ldir="$apimes_studio_llock.d";`,
    `[ "$(cat "$apimes_studio_pid" 2>/dev/null)" = ${pid} ] && exit 0;`,
    posixProcessAliveShellFunction(),
    posixProcessArgsShellFunction(),
    `apimes_studio_launcher=${launcher}; apimes_studio_server=${server}; apimes_studio_standalone=${standalone}; apimes_studio_legacy_rt=${quotePosixShell(input.legacyNodePath ?? '')};`,
    posixSlotServerArgsMatchShellFunction(),
    `${posixLaunchBootIdentityAssignment(input.host)} apimes_studio_lnode=$(uname -n 2>/dev/null || :);`,
    posixMachineIdAssignment(input.host),
    'apimes_studio_lid=${apimes_studio_lmid:-$apimes_studio_lnode};',
    'apimes_studio_self_start=$(if apimes_studio_ps=$(cat "/proc/$$/stat" 2>/dev/null); then printf "%s\\n" "${apimes_studio_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ apimes_studio_p20 _ && printf "%s" "$apimes_studio_p20"; }; else TZ=UTC LC_ALL=C ps -o lstart= -p "$$" 2>/dev/null; fi);',
    'apimes_studio_otag=$(printf "%s" "${apimes_studio_lid:-local}_${apimes_studio_lboot:-noboot}" | tr -c "A-Za-z0-9_-" "_");',
    'apimes_studio_ofile="owner.r_${apimes_studio_otag}.$$"; apimes_studio_ltmp="$apimes_studio_llock.rtmp.${apimes_studio_otag}.$$"; apimes_studio_lheld=0; apimes_studio_flk=;',
    'trap \'rm -f "$apimes_studio_ltmp" 2>/dev/null; if [ "$apimes_studio_lheld" = 1 ]; then rm -f "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi; exec 9>&- 2>/dev/null\' EXIT;',
    ...(input.host.os === 'darwin'
      ? []
      : [
          `if command -v flock >/dev/null 2>&1 && ${openPosixLockDescriptor(9, '>>', '"$apimes_studio_llock.flk"')}; then apimes_studio_fe=$(LC_ALL=C flock -x -n 9 2>&1); apimes_studio_fr=$?; if [ "$apimes_studio_fr" -eq 0 ]; then apimes_studio_flk=flock; elif [ "$apimes_studio_fr" -eq 1 ] && [ -z "$apimes_studio_fe" ]; then exit 0; else exec 9>&-; fi; fi;`
        ]),
    'if mkdir "$apimes_studio_ldir" 2>/dev/null; then',
    'if ( umask 077; printf "%s\\n%s\\n%s\\n%s\\n" "$apimes_studio_lboot" "$apimes_studio_self_start" "$apimes_studio_lid" "$apimes_studio_flk" > "$apimes_studio_ltmp" ) 2>/dev/null && { ln "$apimes_studio_ltmp" "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null || { [ ! -e "$apimes_studio_ldir/$apimes_studio_ofile" ] && command mv "$apimes_studio_ltmp" "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; }; }; then',
    'rm -f "$apimes_studio_ltmp" 2>/dev/null; apimes_studio_oc=$(ls -1 "$apimes_studio_ldir" 2>/dev/null | grep -c "^owner\\.");',
    'if [ "${apimes_studio_oc:-0}" -eq 1 ] && [ -e "$apimes_studio_ldir/$apimes_studio_ofile" ]; then apimes_studio_lheld=1;',
    `apimes_studio_rpb=$(head -n 1 "$apimes_studio_pid-boot" 2>/dev/null); apimes_studio_rm=$(head -c ${APIMES_DAEMON_RUNTIME_METADATA_MAX_BYTES + 1} ${metadataPath} 2>/dev/null);`,
    'apimes_studio_rm_pid=$(printf "%s\\n" "$apimes_studio_rm" | sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' | head -n 1);',
    `if [ "$(cat "$apimes_studio_pid" 2>/dev/null)" != ${pid} ] && { [ -z "$apimes_studio_rpb" ] || [ "$apimes_studio_rpb" = "$apimes_studio_lboot" ]; } && [ "$apimes_studio_rm_pid" = ${pid} ] && printf "%s\\n" "$apimes_studio_rm" | grep -qF ${quotePosixShell(`"${input.runtimeId}"`)} && apimes_studio_alive ${pid} && apimes_studio_ma=$(apimes_studio_args ${pid}) && apimes_studio_matches_args "$apimes_studio_ma"; then`,
    `( umask 077; ${writeOrcadPidAtomicallyCommand(pid, '$apimes_studio_pid')} ); fi;`,
    'else rm -f "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi;',
    'else rm -f "$apimes_studio_ltmp" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi; fi'
  ].join(' ')
}
