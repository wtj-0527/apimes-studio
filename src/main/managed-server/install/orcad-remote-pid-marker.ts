import { APIMES_DAEMON_BUN_RUNTIME_FILENAME } from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { PRIMARY_RUNTIME_METADATA_FILE } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { E2EE_KEYPAIR_FILENAME } from '../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { APIMES_DAEMON_LOCK_FILE_NAME } from '../../orcad/instance-lock/orcad-instance-lock'
import { HOST_INSTALLATION_FILENAME } from '../../runtime/hosts/platform-probe/host-descriptor'
import { DEVICE_REGISTRY_FILENAME } from '../../runtime/rpc/server/pairing/mobile-pairing-files'
import {
  APIMES_DAEMON_LAUNCH_MACHINE_COMMAND,
  APIMES_DAEMON_PID_FILENAME,
  APIMES_DAEMON_PID_MACHINE_FILENAME,
  APIMES_DAEMON_READINESS_MAX_BYTES,
  POSIX_NO_SUCH_PROCESS_CASE,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './orcad-remote-host-support'
import { posixCurrentBootIdentityAssignment } from './remote-install-lock-boot-identity'
import { posixEndedPidNamespaceShellFunction } from './orcad-ended-pid-namespace-shell'
import { openPosixLockDescriptor } from './posix-lock-descriptor'
import { posixLaunchMutexOwnerGoneFunction } from './orcad-launch-mutex-owner'
import { runOwnerProbeCommand } from './orcad-loopback-owner-gone-script'
import {
  APIMES_DAEMON_PROBE_ANSWERS,
  posixRelaunchProbeVerdictCases
} from './orcad-relaunch-probe-verdict'

// A slot's PID marker can be empty or garbled after a crash; these shell pieces write it safely and judge it fail-closed (#51014).

/** Shell that records `value` at `path` via temp file and rename, so an interrupted write leaves no empty marker. */
export function writeOrcadPidAtomicallyCommand(value: string, path: string): string {
  return `{ echo ${value} > "${path}.tmp.$$" && mv -f "${path}.tmp.$$" "${path}" || { rm -f "${path}.tmp.$$"; false; }; }`
}

/** Defines `apimes_studio_slot_busy L S [B]` (0 another process's argv names an entry, 1 none, 2 unprovable) and `apimes_studio_unnamed`. */
export function posixSlotProcessScanShellFunction(): string {
  // The glob expands before this shell forks a reader, so only $$ and $PPID can be the probe.
  // A listed process whose argv cannot be read may run the slot, so it is unprovable, not absent.
  const viaProc =
    'for apimes_studio_sp in /proc/[0-9]*; do apimes_studio_sp=${apimes_studio_sp#/proc/}; ' +
    '{ [ "$apimes_studio_sp" = "$$" ] || [ "$apimes_studio_sp" = "$PPID" ]; } && continue; ' +
    'apimes_studio_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$apimes_studio_sp/cmdline") || ' +
    '{ [ -e "/proc/$apimes_studio_sp" ] && return 2; continue; }; ' +
    'case "$apimes_studio_sa" in *"$1"* | *"$2"*) return 0;; esac; ' +
    // Standalone Bun slots also run BUN_BE_BUN children (detached PTY daemon, CLI); match the server flag.
    'if [ -n "$3" ]; then case "$apimes_studio_sa" in *"$3 --json"*) return 0;; esac; fi; done; return 1;'
  // A subshell that has not exec'd ps yet carries this shell's argv, so skip this shell's children.
  // The match is printed, not exited on, so no shell's last-pipeline-stage semantics matter.
  const viaPs =
    'apimes_studio_sl=$(ps -A -ww -o pid= -o ppid= -o args= 2>/dev/null) && [ -n "$apimes_studio_sl" ] || return 2; ' +
    'apimes_studio_sm=$(printf "%s\\n" "$apimes_studio_sl" | while read -r apimes_studio_sp apimes_studio_spp apimes_studio_sa; do ' +
    '{ [ "$apimes_studio_sp" = "$$" ] || [ "$apimes_studio_sp" = "$PPID" ] || [ "$apimes_studio_spp" = "$$" ]; } && continue; ' +
    // The leading "(" keeps older bash parsers from closing $( at the pattern's ")".
    'case "$apimes_studio_sa" in (*"$1"* | *"$2"*) echo busy; break;; esac; ' +
    'if [ -n "$3" ]; then case "$apimes_studio_sa" in (*"$3 --json"*) echo busy; break;; esac; fi; done); ' +
    '[ -n "$apimes_studio_sm" ] && return 0; return 1;'
  return (
    `apimes_studio_slot_busy() { if [ -r /proc/self/cmdline ]; then ${viaProc} fi; ${viaPs} }; ` +
    // A marker naming no PID is stale only when no process runs this slot.
    'apimes_studio_unnamed() { apimes_studio_slot_busy "$apimes_studio_launcher" "$apimes_studio_server" "$apimes_studio_standalone"; ' +
    'case $? in 1) echo DEAD;; *) echo UNKNOWN;; esac; };'
  )
}

/** Marker line printed before the incumbent PID when a launch reuses an already-running slot process (#59592). */
export const APIMES_DAEMON_LAUNCH_REUSED_MARKER = 'APIMES_DAEMON_LAUNCH_REUSED'
/** Marker line printed before exiting nonzero when the launch guard aborts before spawning any process (#59592). */
export const APIMES_DAEMON_LAUNCH_BLOCKED_MARKER = 'APIMES_DAEMON_LAUNCH_BLOCKED'
/** Key of the line after that marker naming the refusing check, a short code that `describeOrcadLaunchBlocked` spells out. */
export const APIMES_DAEMON_LAUNCH_BLOCKED_REASON_KEY = 'APIMES_DAEMON_LAUNCH_BLOCKED_REASON'
/** Marker line printed immediately after this launch attempt spawns a candidate process (#59592). */
export const APIMES_DAEMON_LAUNCH_SPAWNED_MARKER = 'APIMES_DAEMON_LAUNCH_SPAWNED'

/** Defines `apimes_studio_matches_args ARGS` verifying strict server argv boundaries (never shells or probes mentioning the path). */
export function posixSlotServerArgsMatchShellFunction(): string {
  return (
    'apimes_studio_matches_args() { apimes_studio_s=$1; ' +
    'while :; do case "$apimes_studio_s" in " "* | "\t"*) apimes_studio_s=${apimes_studio_s#?} ;; *) break ;; esac; done; ' +
    '[ -n "$apimes_studio_s" ] || return 1; ' +
    'for apimes_studio_f in --json --bind --port; do ' +
    'case "$apimes_studio_s" in "$apimes_studio_standalone $apimes_studio_f" | "$apimes_studio_standalone $apimes_studio_f "*) return 0 ;; esac; done; ' +
    'apimes_studio_pre=; ' +
    'for apimes_studio_e in "$apimes_studio_launcher" "$apimes_studio_server"; do for apimes_studio_f in --json --bind --port; do ' +
    'case "$apimes_studio_s" in *" $apimes_studio_e $apimes_studio_f" | *" $apimes_studio_e $apimes_studio_f "*) apimes_studio_pre=${apimes_studio_s%%" $apimes_studio_e $apimes_studio_f"*}; break 2 ;; esac; done; done; ' +
    '[ -n "$apimes_studio_pre" ] || return 1; ' +
    // Strip trailing runtime --flags from the end so paths containing " -- " (e.g. "/home/dev -- work/.../node") stay intact.
    'apimes_studio_rt=$apimes_studio_pre; while :; do case "$apimes_studio_rt" in ' +
    '*" --"*) apimes_studio_tail=${apimes_studio_rt##*" "}; case "$apimes_studio_tail" in ' +
    '--*) case "$apimes_studio_tail" in */* | *\'"\'* | *"\'"* | *";"* | *"*"* | *"?"* | *"["*) break ;; ' +
    '*) apimes_studio_rt=${apimes_studio_rt%" $apimes_studio_tail"} ;; esac ;; *) break ;; esac ;; *) break ;; esac; done; ' +
    'case "$apimes_studio_rt" in "") return 1 ;; /*) [ -x "$apimes_studio_rt" ] || case "$apimes_studio_rt" in *\'"\'* | *";"* | *"|"* | *"&"* | *" -"* | *" /"*) return 1 ;; esac ;; *" "* | *"\t"*) return 1 ;; esac; ' +
    'if { [ -n "${apimes_studio_runtime:-}" ] && [ "$apimes_studio_rt" = "$apimes_studio_runtime" ]; } || { [ -n "${apimes_studio_legacy_rt:-}" ] && [ "$apimes_studio_rt" = "$apimes_studio_legacy_rt" ]; }; then return 0; fi; ' +
    `case "\${apimes_studio_rt##*/}" in node | node[0-9.]* | nodejs | bun | bun[0-9.]* | ${APIMES_DAEMON_BUN_RUNTIME_FILENAME} | electron) return 0;; *) return 1;; esac; };`
  )
}

/** Defines `apimes_studio_slot_live_pid`: 0 found (`apimes_studio_live_pid`), 1 confirmed none, 2 inconclusive, 3 a matching server we cannot signal: kill -0 failed with anything but ESRCH (EPERM in practice, another UID). */
export function posixSlotLivePidShellFunction(): string {
  // Under hidepid=1 or shared hosts only processes whose UID can own this slot (or unverifiable UID) make unreadable /proc cmdline inconclusive.
  const procOwnFn =
    'apimes_studio_proc_own() { apimes_studio_pid_state "$1"; [ $? -ne 1 ] || return 1; apimes_studio_puid=$(stat -c %u "/proc/$1" 2>/dev/null); ' +
    '[ -z "$apimes_studio_puid" ] || [ -z "$apimes_studio_suid" ] || [ "$apimes_studio_puid" = "$apimes_studio_suid" ] || { [ -n "$apimes_studio_puid_pid" ] && [ "$apimes_studio_puid" = "$apimes_studio_puid_pid" ]; }; }; '
  // Prefer one `ps` snapshot (O(1) spawns on busy hosts), falling back to raw /proc if `ps` truncates argv despite -ww, and checking raw /proc cmdline for Unicode paths (#65477).
  const viaPs =
    'apimes_studio_sl=$(ps -A -ww -o pid= -o ppid= -o args= 2>/dev/null) || apimes_studio_sl=; ' +
    'if [ -n "$apimes_studio_sl" ] && [ -r "/proc/$$/cmdline" ]; then apimes_studio_scl=$(tr "\\000" " " 2>/dev/null < "/proc/$$/cmdline"); apimes_studio_sps=$(ps -ww -o args= -p "$$" 2>/dev/null); [ "${#apimes_studio_sps}" -lt "$(( ${#apimes_studio_scl} - 4 ))" ] && apimes_studio_sl=; fi; ' +
    'if [ -n "$apimes_studio_sl" ]; then ' +
    'apimes_studio_ps_res=$(printf "%s\\n" "$apimes_studio_sl" | { apimes_studio_ps_hit=0; while read -r apimes_studio_sp apimes_studio_spp apimes_studio_sa; do ' +
    '{ [ "$apimes_studio_sp" = "$$" ] || [ "$apimes_studio_sp" = "$PPID" ] || [ "$apimes_studio_spp" = "$$" ]; } && continue; ' +
    'if apimes_studio_matches_args "$apimes_studio_sa"; then ' +
    'apimes_studio_pid_state "$apimes_studio_sp"; case $? in (0) printf "PID:%s\\n" "$apimes_studio_sp"; apimes_studio_ps_hit=1; break;; (2) printf "EPERM\\n"; apimes_studio_ps_hit=1; break;; esac; fi; ' +
    'case "$apimes_studio_sa" in (\\[?*) if [ -e "/proc/$apimes_studio_sp" ] && [ ! -r "/proc/$apimes_studio_sp/cmdline" ] && apimes_studio_proc_own "$apimes_studio_sp"; then printf "UNK\\n"; apimes_studio_ps_hit=1; break; fi ;; (*"apimes-studiod.js"* | *"apimes-studiod-server.js"* | *"/apimes-studiod --"* | *"/orcad --"*) ' +
    'if [ -r "/proc/$apimes_studio_sp/cmdline" ]; then ' +
    'if apimes_studio_raw=$(tr "\\000" " " 2>/dev/null < "/proc/$apimes_studio_sp/cmdline"); then ' +
    'if apimes_studio_matches_args "$apimes_studio_raw"; then apimes_studio_pid_state "$apimes_studio_sp"; case $? in (0) printf "PID:%s\\n" "$apimes_studio_sp"; apimes_studio_ps_hit=1; break;; (2) printf "EPERM\\n"; apimes_studio_ps_hit=1; break;; esac; fi; ' +
    'elif [ -e "/proc/$apimes_studio_sp" ] && apimes_studio_proc_own "$apimes_studio_sp"; then printf "UNK\\n"; apimes_studio_ps_hit=1; break; fi; ' +
    'elif [ -e "/proc/$apimes_studio_sp" ] && [ -r /proc/self/cmdline ] && apimes_studio_proc_own "$apimes_studio_sp"; then printf "UNK\\n"; apimes_studio_ps_hit=1; break; fi;; esac; done; [ "$apimes_studio_ps_hit" = 0 ] && printf "NONE\\n"; }); ' +
    'case "$apimes_studio_ps_res" in PID:*) apimes_studio_live_pid=${apimes_studio_ps_res#PID:}; return 0;; NONE) return 1;; EPERM) return 3;; *) return 2;; esac; fi; '
  const viaProc =
    '[ -r /proc/self/cmdline ] || return 2; ' +
    'apimes_studio_unreadable=0; ' +
    'for apimes_studio_sp in /proc/[0-9]*; do apimes_studio_sp=${apimes_studio_sp#/proc/}; ' +
    '{ [ "$apimes_studio_sp" = "$$" ] || [ "$apimes_studio_sp" = "$PPID" ]; } && continue; ' +
    'apimes_studio_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$apimes_studio_sp/cmdline") || apimes_studio_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$apimes_studio_sp/cmdline") || { apimes_studio_proc_own "$apimes_studio_sp" && apimes_studio_unreadable=1; continue; }; ' +
    'if apimes_studio_matches_args "$apimes_studio_sa"; then apimes_studio_pid_state "$apimes_studio_sp"; case $? in 0) apimes_studio_live_pid=$apimes_studio_sp; return 0;; 2) return 3;; esac; fi; done; ' +
    '[ "$apimes_studio_unreadable" = 1 ] && return 2; return 1;'
  return `${procOwnFn}apimes_studio_slot_live_pid() { apimes_studio_live_pid=; if [ -r /proc/self/cmdline ]; then apimes_studio_suid=$(stat -c %u "$apimes_studio_ldir" 2>/dev/null || id -u 2>/dev/null); apimes_studio_puid_pid=$(stat -c %u "$apimes_studio_pid" 2>/dev/null); fi; ${viaPs}${viaProc} };`
}

/** Assigns `apimes_studio_lboot` (boot + PID-namespace identity) and `apimes_studio_pns` (Linux PID-ns inode) consistently across mutex holders. */
export function posixLaunchBootIdentityAssignment(host: RemoteHostPlatform): string {
  const pidNs =
    host.os === 'darwin'
      ? 'apimes_studio_pns=;'
      : 'apimes_studio_pns=$(readlink /proc/self/ns/pid 2>/dev/null); apimes_studio_pns=${apimes_studio_pns#*:}; ' +
        'if [ -z "$apimes_studio_lboot" ] && [ -n "$kernel_boot_id" ] && [ -n "$apimes_studio_pns" ]; then apimes_studio_lboot="linux:$kernel_boot_id:/$apimes_studio_pns"; ' +
        'elif [ -n "$apimes_studio_lboot" ] && [ -n "$apimes_studio_pns" ]; then case "$apimes_studio_lboot" in *:*:*) apimes_studio_lboot="$apimes_studio_lboot/$apimes_studio_pns" ;; *:*) apimes_studio_lboot="$apimes_studio_lboot:$apimes_studio_pns" ;; esac; fi;'
  return `${posixCurrentBootIdentityAssignment(host, 'apimes_studio_lboot')} ${pidNs}`
}

/** Assigns validated persistent `apimes_studio_lmid` matching `profileStateAccessMachineIdentity()` (rejecting all-zero placeholders). */
export function posixMachineIdAssignment(host: RemoteHostPlatform): string {
  return host.os === 'darwin'
    ? 'apimes_studio_lmid=$(ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | sed -n \'s/.*"IOPlatformUUID" = "\\([^"]*\\)".*/\\1/p\' | head -n 1 | tr "A-Z" "a-z"); case "$apimes_studio_lmid" in *[!0-9a-f-]* | 00000000-0000-0000-0000-000000000000) apimes_studio_lmid= ;; ????????-????-????-????-????????????) ;; *) apimes_studio_lmid= ;; esac;'
    : 'apimes_studio_lmid=$(cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null || :); apimes_studio_lmid=$(printf "%s" "$apimes_studio_lmid" | tr "A-Z" "a-z"); case "$apimes_studio_lmid" in *[!0-9a-f]* | 00000000000000000000000000000000) apimes_studio_lmid= ;; ????????????????????????????????) ;; *) apimes_studio_lmid= ;; esac;'
}

/** Per-slot mutex + live-incumbent guard so duplicate/concurrent launches never clobber live markers (#59592). */
export function posixSlotLaunchGuardCommands(args: {
  host: RemoteHostPlatform
  lockPath: string
  pidFile: string
  readinessFile: string
  slotBootTag: string
  crossNsProbe: string
  launcher: string
  server: string
  standalone: string
  legacyNodePath?: string
  /** The user asked to set the last server's files aside: only proof passes, and it is fingerprinted. */
  setAside?: boolean
}): string[] {
  const machineIdAssignment = posixMachineIdAssignment(args.host)
  const dataRootOwnedCheck =
    // Prove userDataDir belongs to this host/launch before treating REFUSED or CLEAN probes as exit evidence.
    'apimes_studio_data_root_owned=0; if [ "$apimes_studio_is_local_fs" = 1 ] || [ "$apimes_studio_same_machine" = 1 ]; then ' +
    'if [ -n "$apimes_studio_pb" ]; then [ "$(cat "$apimes_studio_data_boot" 2>/dev/null)" = "$apimes_studio_pb" ] && apimes_studio_data_root_owned=1; ' +
    'elif [ "$apimes_studio_is_local_fs" = 1 ]; then apimes_studio_pm_bid=$(head -n 1 "$apimes_studio_pm_file" 2>/dev/null); apimes_studio_cur_bid=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); ' +
    '[ -n "$apimes_studio_pm_bid" ] && [ "$apimes_studio_pm_bid" = "$apimes_studio_cur_bid" ] && apimes_studio_legacy_data_owned && apimes_studio_data_root_owned=1; fi; fi;'
  const bootTimeAssignment =
    args.host.os === 'darwin'
      ? 'apimes_studio_bt=${apimes_studio_lboot#darwin:};'
      : 'apimes_studio_bt=$(while read -r apimes_studio_k apimes_studio_v _; do [ "$apimes_studio_k" = "btime" ] && { printf "%s" "$apimes_studio_v"; break; }; done < /proc/stat 2>/dev/null);'
  const localPathCheckFn =
    args.host.os === 'darwin'
      ? 'apimes_studio_path_is_local() { [ "$(df -l "$1" 2>/dev/null | wc -l)" -ge 2 ]; };'
      : 'apimes_studio_path_is_local() { ' +
        'apimes_studio_mp=$(stat -c %m "$1" 2>/dev/null); ' +
        'case "$apimes_studio_mp" in /*) ;; *) apimes_studio_mp=$(df -P "$1" 2>/dev/null | { read -r _; read -r _ _ _ _ _ apimes_studio_m && printf "%s" "$apimes_studio_m"; }) ;; esac; ' +
        'case "$apimes_studio_mp" in *" "* | *"\\\\"*) apimes_studio_mp_esc=$(printf "%s" "$apimes_studio_mp" | sed \'s/\\\\/\\\\134/g; s/ /\\\\040/g\') ;; *) apimes_studio_mp_esc=$apimes_studio_mp ;; esac; ' +
        'apimes_studio_fstype=; apimes_studio_fsrc=; ' +
        'if [ -n "$apimes_studio_mp_esc" ] && [ -r /proc/self/mountinfo ]; then ' +
        'while read -r _ _ _ _ apimes_studio_m5 apimes_studio_mrest; do ' +
        'if [ "$apimes_studio_m5" = "$apimes_studio_mp_esc" ]; then apimes_studio_mafter=${apimes_studio_mrest#*" - "}; ' +
        'if [ "$apimes_studio_mafter" != "$apimes_studio_mrest" ]; then apimes_studio_fstype=${apimes_studio_mafter%% *}; apimes_studio_fsrc=${apimes_studio_mafter#* }; apimes_studio_fsrc=${apimes_studio_fsrc%% *}; fi; fi; ' +
        'done < /proc/self/mountinfo; fi; ' +
        'case "$apimes_studio_fsrc" in //*) apimes_studio_fstype= ;; /dev/*) ;; *:*) apimes_studio_fstype= ;; esac; ' +
        'case "$apimes_studio_fstype" in ' +
        'ext2 | ext3 | ext4 | xfs | btrfs | zfs | f2fs | jfs | reiserfs | bcachefs | tmpfs | ramfs | overlay | overlayfs | ecryptfs | vfat | exfat | ntfs | ntfs3 | apfs | hfsplus | ufs | nilfs2 | erofs | squashfs) return 0 ;; ' +
        'fuseblk) case "$apimes_studio_fsrc" in /dev/*) return 0 ;; esac ;; esac; return 1; };'
  const devFlag = args.host.os === 'darwin' ? '-f %d' : '-c %d'
  const fileMtimeExpr = (varName: string): string =>
    args.host.os === 'darwin'
      ? `stat -f %m "$${varName}" 2>/dev/null`
      : `stat -c %Y "$${varName}" 2>/dev/null`
  const flockAcquire =
    args.host.os === 'darwin'
      ? ''
      : `if apimes_studio_path_is_local "$apimes_studio_sd" && command -v flock >/dev/null 2>&1 && ${openPosixLockDescriptor(9, '>>', '"$apimes_studio_llock.flk"')}; then while :; do apimes_studio_fe=$(LC_ALL=C flock -x -n 9 2>&1); apimes_studio_fr=$?; if [ "$apimes_studio_fr" -eq 0 ]; then apimes_studio_flk=flock; break; elif [ "$apimes_studio_fr" -eq 1 ] && [ -z "$apimes_studio_fe" ]; then [ "$(date +%s)" -ge "$apimes_studio_lend" ] && apimes_studio_guard_abort M1; apimes_studio_wstep; else exec 9>&-; break; fi; done; fi; `
  const localRebootCheck =
    `apimes_studio_pm_mt=$(${fileMtimeExpr('apimes_studio_need_reboot_check')}); ` +
    'apimes_studio_is_local_fs=0; apimes_studio_path_is_local "$apimes_studio_need_reboot_check" && apimes_studio_is_local_fs=1; ' +
    'apimes_studio_same_machine=0; [ -n "$apimes_studio_lmid" ] && [ "$apimes_studio_pb_mid" = "$apimes_studio_lmid" ] && apimes_studio_same_machine=1; ' +
    'if [ "$apimes_studio_is_local_fs" = 1 ]; then ' +
    'case "$apimes_studio_pm_mt:$apimes_studio_bt" in [0-9]*:[0-9]*) [ "$apimes_studio_pm_mt" -lt "$apimes_studio_bt" ] && apimes_studio_local_reboot=1 ;; esac; fi; ' +
    'if [ "$apimes_studio_local_reboot" = 0 ]; then ' +
    `${dataRootOwnedCheck} ${runOwnerProbeCommand('apimes_studio_ns_probe', args.setAside)} ` +
    `case "$apimes_studio_ns_probe" in ${posixRelaunchProbeVerdictCases(args.host, fileMtimeExpr)} esac; fi;`
  const inData = (name: string): string => `"$apimes_studio_ud/${name}"`
  return [
    `apimes_studio_llock=${args.lockPath}; apimes_studio_rfile=${args.readinessFile}; apimes_studio_data_boot=${inData(`.apimes-studiod-launch-boot-${args.slotBootTag}`)}; apimes_studio_devices_file=${inData(DEVICE_REGISTRY_FILENAME)};`,
    `apimes_studio_host_inst_file=${inData(HOST_INSTALLATION_FILENAME)}; apimes_studio_keypair_file=${inData(E2EE_KEYPAIR_FILENAME)}; apimes_studio_meta_file=${inData(PRIMARY_RUNTIME_METADATA_FILE)}; apimes_studio_inst_lock=${inData(APIMES_DAEMON_LOCK_FILE_NAME)};`,
    // Define once so WSL direct-exec commands stay well under MAX_COMMAND_LINE_CHARS.
    // The answer is the probe's last non-empty line (a runtime may warn on stdout first); only a known answer is echoed.
    `apimes_studio_ns_probe_fn() { apimes_studio_npo=$( { ${args.crossNsProbe}; } | LC_ALL=C tr -d '\\r' | LC_ALL=C sed -n '/[^[:space:]]/h; \${x;p;}'); case "$apimes_studio_npo" in ${APIMES_DAEMON_PROBE_ANSWERS} | CLEAN@???? | REFUSED@???? | MISSING_SOCK@????${args.setAside ? ' | HELD:[DPSX]:*' : ''}) echo "$apimes_studio_npo" ;; *) echo OTHER ;; esac; }; apimes_studio_login_umask=$(umask); umask 077; ` +
      `apimes_studio_rfile_ready() { [ -s "$apimes_studio_rfile" ] || return 1; [ "$(head -c ${APIMES_DAEMON_READINESS_MAX_BYTES + 1} "$apimes_studio_rfile" 2>/dev/null | wc -c)" -le ${APIMES_DAEMON_READINESS_MAX_BYTES} ] || return 2; head -c ${APIMES_DAEMON_READINESS_MAX_BYTES} "$apimes_studio_rfile" 2>/dev/null | grep -q '"orca_server_ready"'; };`,
    'apimes_studio_jstr() { sed -n \'s/.*"\'"$1"\'"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p\' ${2:+"$2"} 2>/dev/null | head -n 1; }; ' +
      'apimes_studio_legacy_data_owned() { ' +
      'apimes_studio_rfile_ready || return 1; ' +
      `apimes_studio_rdev=$(head -c ${APIMES_DAEMON_READINESS_MAX_BYTES} "$apimes_studio_rfile" 2>/dev/null | apimes_studio_jstr deviceId); ` +
      '[ -n "$apimes_studio_rdev" ] && grep -qF "\\"$apimes_studio_rdev\\"" "$apimes_studio_devices_file" 2>/dev/null && return 0; ' +
      `apimes_studio_rcode=$(head -c ${APIMES_DAEMON_READINESS_MAX_BYTES} "$apimes_studio_rfile" 2>/dev/null | sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"orca:\\/\\/pair?code=\\([^"&]*\\)".*/\\1/p' | head -n 1); ` +
      'if [ -n "$apimes_studio_rcode" ]; then ' +
      'case $(( ${#apimes_studio_rcode} % 4 )) in 2) apimes_studio_rcode="$apimes_studio_rcode==" ;; 3) apimes_studio_rcode="$apimes_studio_rcode=" ;; esac; ' +
      'apimes_studio_rdec=$(printf "%s" "$apimes_studio_rcode" | tr "_-" "/+" | { base64 -d 2>/dev/null || base64 -D 2>/dev/null; }); ' +
      'apimes_studio_inst=$(apimes_studio_jstr installationId "$apimes_studio_host_inst_file"); [ -n "$apimes_studio_inst" ] && case "$apimes_studio_rdec" in *"\\"$apimes_studio_inst\\""*) return 0 ;; esac; ' +
      'apimes_studio_pk=$(apimes_studio_jstr publicKeyB64 "$apimes_studio_keypair_file"); [ -n "$apimes_studio_pk" ] && case "$apimes_studio_rdec" in *"\\"$apimes_studio_pk\\""*) return 0 ;; esac; fi; ' +
      '{ [ -n "$apimes_studio_rdev" ] || [ -n "$apimes_studio_rcode" ]; } && return 1; ' +
      `if [ -e "$apimes_studio_meta_file" ]; then apimes_studio_rrt=$(head -c ${APIMES_DAEMON_READINESS_MAX_BYTES} "$apimes_studio_rfile" 2>/dev/null | apimes_studio_jstr runtimeId); [ -n "$apimes_studio_rrt" ] && grep -qF "\\"$apimes_studio_rrt\\"" "$apimes_studio_meta_file" 2>/dev/null; return $?; fi; ` +
      // Cleanly stopped legacy slot with pairing.available:false: boundEndpoint was already probed non-Orca/refused; require same local mount as slot.
      `${args.host.os === 'darwin' ? '' : '[ -n "$apimes_studio_pm" ] && '}{ [ -z "$apimes_studio_need_reboot_check" ] || [ "$apimes_studio_need_reboot_check" = "$apimes_studio_pm_file" ]; } && head -c ${APIMES_DAEMON_READINESS_MAX_BYTES} "$apimes_studio_rfile" 2>/dev/null | grep -q '"boundEndpoint"[[:space:]]*:[[:space:]]*"ws://' && apimes_studio_path_is_local "$apimes_studio_sd" && apimes_studio_path_is_local "$apimes_studio_ud" && apimes_studio_sdev=$(stat ${devFlag} "$apimes_studio_sd" 2>/dev/null) && apimes_studio_udev=$(stat ${devFlag} "$apimes_studio_ud" 2>/dev/null) && [ -n "$apimes_studio_sdev" ] && [ "$apimes_studio_sdev" = "$apimes_studio_udev" ]; };`,
    // Require kernel reboot or verified same-PID-namespace identity before treating orcad.lock as dead on Linux.
    ...posixEndedPidNamespaceShellFunction(args.host),
    `apimes_studio_inst_lock_dead() { ` +
      'apimes_studio_lk_mid=$(apimes_studio_jstr machineIdentity "$apimes_studio_inst_lock"); ' +
      '{ [ -z "$apimes_studio_lk_mid" ] || { [ -n "$apimes_studio_lmid" ] && [ "$apimes_studio_lk_mid" = "$apimes_studio_lmid" ]; }; } || return 1; ' +
      `apimes_studio_lkm=$(${fileMtimeExpr('apimes_studio_inst_lock')}); ` +
      'case "$apimes_studio_lkm:$apimes_studio_bt" in [0-9]*:[0-9]*) [ "$apimes_studio_lkm" -lt "$apimes_studio_bt" ] && return 0 ;; esac; ' +
      `${
        args.host.os === 'darwin'
          ? 'apimes_studio_lk_pid=$(sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' "$apimes_studio_inst_lock" 2>/dev/null | head -n 1); case "$apimes_studio_lk_pid" in "" | 0* | *[!0-9]* | ??????????*) return 1 ;; esac; apimes_studio_pid_state "$apimes_studio_lk_pid"; [ $? -eq 1 ]; };'
          : 'apimes_studio_lk_bid=$(apimes_studio_jstr bootId "$apimes_studio_inst_lock"); apimes_studio_cur_bid=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); [ -n "$apimes_studio_lk_bid" ] && [ -n "$apimes_studio_cur_bid" ] && [ "$apimes_studio_lk_bid" != "$apimes_studio_cur_bid" ] && return 0; ' +
            'apimes_studio_lk_pns=$(apimes_studio_jstr linuxPidNs "$apimes_studio_inst_lock"); if [ -n "$apimes_studio_lk_pns" ]; then [ -n "$apimes_studio_pns" ] || return 1; if [ "$apimes_studio_lk_pns" != "$apimes_studio_pns" ]; then [ -n "$apimes_studio_lk_bid" ] && [ "$apimes_studio_lk_bid" = "$apimes_studio_cur_bid" ] && [ -n "$apimes_studio_lk_mid" ] && [ -n "$apimes_studio_lmid" ] && apimes_studio_pns_ended "$apimes_studio_lk_pns"; return $?; fi; else apimes_studio_lk_host=$(apimes_studio_jstr host "$apimes_studio_inst_lock"); { [ -z "$apimes_studio_lk_host" ] || [ "$apimes_studio_lk_host" = "$apimes_studio_lnode" ]; } || return 1; case "$apimes_studio_lkm" in [0-9]*) [ "$(($(date +%s) - apimes_studio_lkm))" -ge 300 ] || return 1 ;; *) return 1 ;; esac; fi; ' +
            'apimes_studio_lk_pid=$(sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' "$apimes_studio_inst_lock" 2>/dev/null | head -n 1); case "$apimes_studio_lk_pid" in "" | 0* | *[!0-9]* | ??????????*) return 1 ;; esac; ' +
            'apimes_studio_lk_st=$(apimes_studio_jstr linuxStartTicks "$apimes_studio_inst_lock"); case "$apimes_studio_lk_st" in *[!0-9]*) apimes_studio_lk_st= ;; esac; apimes_studio_pid_state "$apimes_studio_lk_pid"; apimes_studio_lks=$?; [ "$apimes_studio_lks" -eq 1 ] && return 0; [ "$apimes_studio_lks" -eq 0 ] && [ -n "$apimes_studio_lk_st" ] && { apimes_studio_lk_cs=$(apimes_studio_pstart "$apimes_studio_lk_pid" 2>/dev/null); [ -n "$apimes_studio_lk_cs" ] && [ "$apimes_studio_lk_cs" != "$apimes_studio_lk_st" ]; }; };'
      }`,
    posixProcessAliveShellFunction(),
    // 0 live same-UID, 1 proven absent/zombie, 2 EPERM/unverifiable (foreign UID).
    `apimes_studio_pid_state() { apimes_studio_pe=$(LC_ALL=C kill -0 "$1" 2>&1) || { case "$apimes_studio_pe" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 1;; *) return 2;; esac; }; ` +
      'apimes_studio_st=$(ps -o stat= -p "$1" 2>/dev/null) && [ -n "$apimes_studio_st" ] || apimes_studio_st=$(cat "/proc/$1/stat" 2>/dev/null) && apimes_studio_st=${apimes_studio_st##*") "}; ' +
      'case "$apimes_studio_st" in Z*) return 1;; esac; return 0; };',
    posixProcessArgsShellFunction(),
    `apimes_studio_launcher=${args.launcher}; apimes_studio_server=${args.server}; apimes_studio_standalone=${args.standalone};${args.legacyNodePath !== undefined ? ` apimes_studio_legacy_rt=${quotePosixShell(args.legacyNodePath)};` : ''}`,
    posixSlotServerArgsMatchShellFunction(),
    'apimes_studio_matches_slot() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 1; ' +
      'apimes_studio_ma=$(apimes_studio_args "$1") || return 1; apimes_studio_matches_args "$apimes_studio_ma"; };',
    posixSlotLivePidShellFunction(),
    // Single universal POSIX mutex (mkdir + host/boot/PID-scoped owner file + start-time identity + rmdir; no unmatched globs for zsh NOMATCH).
    'apimes_studio_lock_claim() { apimes_studio_oc=$(ls -1 "$1" 2>/dev/null | grep -c "^owner\\."); [ "${apimes_studio_oc:-0}" -eq 1 ] && [ -e "$1/$apimes_studio_ofile" ]; }; ' +
      'apimes_studio_pstart() { if apimes_studio_ps=$(cat "/proc/$1/stat" 2>/dev/null); then printf "%s\\n" "${apimes_studio_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ apimes_studio_p20 _ && printf "%s" "$apimes_studio_p20"; }; else TZ=UTC LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null; fi; }; ' +
      `apimes_studio_guard_abort() { printf "%s\\n%s=%s\\n" ${APIMES_DAEMON_LAUNCH_BLOCKED_MARKER} ${APIMES_DAEMON_LAUNCH_BLOCKED_REASON_KEY} "$1"; exit 1; }; ${posixLaunchMutexOwnerGoneFunction(args.host, fileMtimeExpr)} apimes_studio_owner_here() { [ -n "$apimes_studio_lboot" ] && { [ "$1" = "$apimes_studio_lboot" ] || { [ -n "$apimes_studio_pns" ] && [ "\${1%:*}" = "\${apimes_studio_lboot%:*}" ] && [ "\${1#*/}" = "$apimes_studio_pns" ]; }; }; }; apimes_studio_fin_boot() { [ -n "$apimes_studio_lboot" ] && [ "$apimes_studio_flk" = flock ] || return 0; apimes_studio_pbt="$apimes_studio_pid-boot.tmp.$$"; printf "%s\\n%s\\n" "$apimes_studio_lboot" "$apimes_studio_lmid" > "$apimes_studio_pbt" 2>/dev/null && command mv -f "$apimes_studio_pbt" "$apimes_studio_pid-boot" 2>/dev/null || { rm -f "$apimes_studio_pbt" 2>/dev/null; return 1; }; }; ` +
      'apimes_studio_wstep() { sleep 0.05 2>/dev/null || sleep 1; }; ' +
      `${posixLaunchBootIdentityAssignment(args.host)} ${bootTimeAssignment} ${machineIdAssignment} ${localPathCheckFn} ` +
      'apimes_studio_lnode=$(uname -n 2>/dev/null || :); apimes_studio_lid=${apimes_studio_lmid:-$apimes_studio_lnode}; apimes_studio_self_start=$(apimes_studio_pstart "$$" 2>/dev/null || :); ' +
      'apimes_studio_otag=$(printf "%s" "${apimes_studio_lid:-local}_${apimes_studio_lboot:-noboot}" | tr -c "A-Za-z0-9_-" "_"); apimes_studio_ofile="owner.${apimes_studio_otag}.$$"; ' +
      'apimes_studio_ldir="$apimes_studio_llock.d"; apimes_studio_ltmp="$apimes_studio_llock.tmp.${apimes_studio_otag}.$$"; apimes_studio_ticket=; apimes_studio_spid=; apimes_studio_dbt=; apimes_studio_pbt=; apimes_studio_dbb=; apimes_studio_lheld=0; apimes_studio_flk=; ' +
      'trap \'rm -f "$apimes_studio_ltmp" ${apimes_studio_dbt:+"$apimes_studio_dbt"} ${apimes_studio_pbt:+"$apimes_studio_pbt"} ${apimes_studio_dbb:+"$apimes_studio_dbb"} ${apimes_studio_ticket:+"$apimes_studio_ticket"} ${apimes_studio_spid:+"$apimes_studio_spid" "$apimes_studio_spid.tmp"} 2>/dev/null; if [ "$apimes_studio_lheld" = 1 ]; then rm -f "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi; exec 9>&- 2>/dev/null\' EXIT; ' +
      "trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM; " +
      `apimes_studio_lend=$(($(date +%s) + 11)); ${flockAcquire}` +
      'apimes_studio_lempty=0; while :; do ' +
      'if mkdir "$apimes_studio_ldir" 2>/dev/null; then ' +
      'if printf "%s\\n%s\\n%s\\n%s\\n" "$apimes_studio_lboot" "$apimes_studio_self_start" "$apimes_studio_lid" "$apimes_studio_flk" > "$apimes_studio_ltmp" 2>/dev/null && { ln "$apimes_studio_ltmp" "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null || { [ ! -e "$apimes_studio_ldir/$apimes_studio_ofile" ] && command mv "$apimes_studio_ltmp" "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; }; }; then ' +
      'rm -f "$apimes_studio_ltmp" 2>/dev/null; ' +
      'if apimes_studio_lock_claim "$apimes_studio_ldir"; then apimes_studio_lheld=1; break; fi; ' +
      'rm -f "$apimes_studio_ldir/$apimes_studio_ofile" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; ' +
      'else rm -f "$apimes_studio_ltmp" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi; ' +
      'else apimes_studio_seen=0; apimes_studio_owners=$(ls -1 "$apimes_studio_ldir" 2>/dev/null | grep "^owner\\."); ' +
      'if [ -n "$apimes_studio_owners" ]; then apimes_studio_seen=1; apimes_studio_lempty=0; ' +
      'printf "%s\\n" "$apimes_studio_owners" | while IFS= read -r apimes_studio_on; do apimes_studio_of="$apimes_studio_ldir/$apimes_studio_on"; [ -e "$apimes_studio_of" ] || continue; ' +
      'apimes_studio_lp=${apimes_studio_on##*.}; ' +
      'apimes_studio_oh=$(head -n 1 "$apimes_studio_of" 2>/dev/null); apimes_studio_os=$(sed -n "2p" "$apimes_studio_of" 2>/dev/null); apimes_studio_omid=$(sed -n "3p" "$apimes_studio_of" 2>/dev/null); apimes_studio_oflk=$(sed -n "4p" "$apimes_studio_of" 2>/dev/null); ' +
      'case "$apimes_studio_lp" in "" | 0* | *[!0-9]* | ??????????* ) ;; * ) ' +
      'apimes_studio_reclaim=0; apimes_studio_owner_gone && apimes_studio_reclaim=1; ' +
      'if [ "$apimes_studio_reclaim" = 1 ]; then rm -f "$apimes_studio_of" 2>/dev/null; rmdir "$apimes_studio_ldir" 2>/dev/null; fi;; esac; done; fi; ' +
      'if [ "$apimes_studio_seen" = 0 ] && [ -d "$apimes_studio_ldir" ]; then ' +
      'apimes_studio_lempty=$((apimes_studio_lempty + 1)); [ "$apimes_studio_lempty" -ge 5 ] && { rmdir "$apimes_studio_ldir" 2>/dev/null; apimes_studio_lempty=0; }; fi; fi; ' +
      '[ "$(date +%s)" -ge "$apimes_studio_lend" ] && apimes_studio_guard_abort M2; ' +
      'apimes_studio_wstep; done;',
    // Never replace markers from another host or isolated PID namespace; verify boot+PID-ns identity independently of hostname.
    `apimes_studio_pm_file="$apimes_studio_pid${APIMES_DAEMON_PID_MACHINE_FILENAME.slice(APIMES_DAEMON_PID_FILENAME.length)}";`,
    'apimes_studio_pm_boot_file="$apimes_studio_pid-boot";',
    'apimes_studio_pb=$(head -n 1 "$apimes_studio_pm_boot_file" 2>/dev/null); apimes_studio_pb_mid=$(sed -n "2p" "$apimes_studio_pm_boot_file" 2>/dev/null); apimes_studio_pb_st=$(sed -n "3p" "$apimes_studio_pm_boot_file" 2>/dev/null); apimes_studio_pm=$(cat "$apimes_studio_pm_file" 2>/dev/null); ' +
      'apimes_studio_need_reboot_check=; ' +
      'if [ -n "$apimes_studio_pb" ]; then ' +
      'apimes_studio_same_boot=0; ' +
      'if [ -n "$apimes_studio_lboot" ] && { [ "$apimes_studio_pb" = "$apimes_studio_lboot" ] || { [ -n "$apimes_studio_pns" ] && case "$apimes_studio_pb" in */*) [ "${apimes_studio_pb%:*}" = "${apimes_studio_lboot%:*}" ] && [ "${apimes_studio_pb##*/}" = "$apimes_studio_pns" ] ;; *) false ;; esac; }; }; then apimes_studio_same_boot=1; fi; ' +
      'if [ "$apimes_studio_same_boot" != 1 ] || { [ -n "$apimes_studio_pb_mid" ] && [ -n "$apimes_studio_lmid" ] && [ "$apimes_studio_pb_mid" != "$apimes_studio_lmid" ]; }; then apimes_studio_need_reboot_check=$apimes_studio_pm_boot_file; fi; ' +
      `elif [ -n "$apimes_studio_pm" ]; then apimes_studio_here=$(${APIMES_DAEMON_LAUNCH_MACHINE_COMMAND} 2>/dev/null); ` +
      '[ "$apimes_studio_pm" != "$apimes_studio_here" ] && apimes_studio_need_reboot_check=$apimes_studio_pm_file; fi; ' +
      'if [ -n "$apimes_studio_need_reboot_check" ]; then ' +
      `apimes_studio_local_reboot=0; ${localRebootCheck} ` +
      '[ "$apimes_studio_local_reboot" = 1 ] || apimes_studio_guard_abort "F:$apimes_studio_ns_probe:$apimes_studio_is_local_fs$apimes_studio_data_root_owned"; fi;',
    `apimes_studio_cur_pid=$(cat ${args.pidFile} 2>/dev/null);`,
    'case "$apimes_studio_cur_pid" in "" | 0* | *[!0-9]* | ??????????* ) ;; ' +
      '* ) if [ "$apimes_studio_cur_pid" != "$$" ] && [ "$apimes_studio_cur_pid" != "$PPID" ]; then ' +
      'apimes_studio_pid_state "$apimes_studio_cur_pid"; apimes_studio_cps=$?; ' +
      'if [ "$apimes_studio_cps" -eq 0 ]; then ' +
      'if apimes_studio_cur_ma=$(apimes_studio_args "$apimes_studio_cur_pid"); then ' +
      `if apimes_studio_matches_args "$apimes_studio_cur_ma"; then printf "%s\\n%s\\n" ${APIMES_DAEMON_LAUNCH_REUSED_MARKER} "$apimes_studio_cur_pid"; exit 0; fi; ` +
      'elif apimes_studio_alive "$apimes_studio_cur_pid"; then apimes_studio_guard_abort P1; fi; ' +
      'elif [ "$apimes_studio_cps" -eq 2 ]; then ' +
      'if ! apimes_studio_cur_ma=$(apimes_studio_args "$apimes_studio_cur_pid") || apimes_studio_matches_args "$apimes_studio_cur_ma"; then apimes_studio_guard_abort P2; fi; fi; fi;; esac;',
    'apimes_studio_slot_live_pid; apimes_studio_scan_st=$?;',
    // Defer .apimes-studiod-pid repair until the caller validates runtime metadata ownership so stale readiness is never promoted to LIVE.
    `if [ "$apimes_studio_scan_st" -eq 0 ] && [ -n "$apimes_studio_live_pid" ]; then printf "%s\\n%s\\n" ${APIMES_DAEMON_LAUNCH_REUSED_MARKER} "$apimes_studio_live_pid"; exit 0; fi;`,
    'case "$apimes_studio_scan_st" in 2) apimes_studio_guard_abort S1 ;; 3) apimes_studio_guard_abort S2 ;; esac;',
    // Unmarked slots, legacy .orcad-pid-machine, or Linux hosts without PID-ns ID lack namespace identity; probe the data root before replacing markers.
    'if { [ -z "$apimes_studio_pb" ] || { [ -r /proc/self/cmdline ] && [ -z "$apimes_studio_pns" ]; }; } && [ -z "$apimes_studio_need_reboot_check" ]; then ' +
      `${runOwnerProbeCommand('apimes_studio_leg_probe', args.setAside)} ` +
      'case "$apimes_studio_leg_probe" in CLEAN | REFUSED | MISSING_SOCK) ' +
      'apimes_studio_rfile_ready; case $? in 0) apimes_studio_legacy_data_owned || apimes_studio_guard_abort U1 ;; 2) apimes_studio_guard_abort U2 ;; esac; ' +
      'if [ "$apimes_studio_leg_probe" = REFUSED ]; then { apimes_studio_path_is_local "$apimes_studio_meta_file" && { [ ! -e "$apimes_studio_inst_lock" ] || { apimes_studio_path_is_local "$apimes_studio_inst_lock" && apimes_studio_inst_lock_dead; }; }; } || apimes_studio_guard_abort U:REFUSED; fi; ' +
      'if [ "$apimes_studio_leg_probe" = MISSING_SOCK ]; then { [ -e "$apimes_studio_inst_lock" ] && apimes_studio_path_is_local "$apimes_studio_inst_lock" && apimes_studio_inst_lock_dead; } || apimes_studio_guard_abort U:MISSING_SOCK; fi ;; ' +
      'BAD_META) apimes_studio_rfile_ready; case $? in 0) apimes_studio_legacy_data_owned || apimes_studio_guard_abort U1 ;; 2) apimes_studio_guard_abort U2 ;; esac; apimes_studio_leg_ok=0; apimes_studio_leg_lk=; ' +
      `if [ -e "$apimes_studio_inst_lock" ]; then if apimes_studio_path_is_local "$apimes_studio_inst_lock"; then apimes_studio_leg_lk=1; apimes_studio_lkm=$(${fileMtimeExpr('apimes_studio_inst_lock')}); case "$apimes_studio_lkm" in [0-9]*) [ "$(($(date +%s) - apimes_studio_lkm))" -gt 30 ] && apimes_studio_inst_lock_dead && apimes_studio_leg_ok=1 ;; esac; fi; ` +
      `elif [ -e "$apimes_studio_meta_file" ] && apimes_studio_path_is_local "$apimes_studio_meta_file"; then apimes_studio_mm=$(${fileMtimeExpr('apimes_studio_meta_file')}); case "$apimes_studio_mm:$apimes_studio_bt" in [0-9]*:[0-9]*) [ "$apimes_studio_mm" -lt "$apimes_studio_bt" ] && apimes_studio_leg_ok=1 ;; esac; fi; [ "$apimes_studio_leg_ok" = 1 ] || { [ -z "$apimes_studio_leg_lk" ] || apimes_studio_guard_abort U:BAD_META:LOCK; apimes_studio_guard_abort U:BAD_META; } ;; ` +
      '*) apimes_studio_guard_abort "U:$apimes_studio_leg_probe" ;; esac; fi;'
  ]
}

/** Hold the launch lock until the launched PID has exec'd into the server (or exited); only abort proven hung wrappers. */
export function posixWaitForSlotExecCommand(pidExpr: string): string {
  return (
    'apimes_studio_eend=$(($(date +%s) + 10)); ' +
    `while [ "$(date +%s)" -lt "$apimes_studio_eend" ] && apimes_studio_alive ${pidExpr} && ! apimes_studio_matches_slot ${pidExpr}; do apimes_studio_wstep; done; ` +
    `if apimes_studio_matches_slot ${pidExpr}; then :; ` +
    `elif ! apimes_studio_alive ${pidExpr}; then [ ! -e "$apimes_studio_inst_lock" ] && [ ! -e "$apimes_studio_meta_file" ] && [ ! -s "$apimes_studio_rfile" ] && rm -f "$apimes_studio_pid-boot" "$apimes_studio_data_boot" 2>/dev/null || :; ` +
    `else apimes_studio_ea=$(apimes_studio_args ${pidExpr} 2>/dev/null); ` +
    'while :; do case "$apimes_studio_ea" in " "* | "\t"*) apimes_studio_ea=${apimes_studio_ea#?} ;; *) break ;; esac; done; ' +
    'case "$apimes_studio_ea" in sh\\ * | */sh\\ * | bash\\ * | */bash\\ * | dash\\ * | */dash\\ * | zsh\\ * | */zsh\\ * | ash\\ * | */ash\\ * | ksh\\ * | */ksh\\ *) ' +
    `case "$apimes_studio_ea" in *"apimes_studio_matches_slot()"* | *"apimes-studiod-launch"* | *"orcad-launch"*) kill ${pidExpr} 2>/dev/null || :; rm -f "$apimes_studio_pid" 2>/dev/null || :;; esac;; esac; ` +
    'exit 1; fi;'
  )
}
