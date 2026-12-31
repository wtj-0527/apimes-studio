import {
  APIMES_DAEMON_RECLAIM_STALE_LOCK_FLAG,
  APIMES_DAEMON_STALE_LOCK_DATA_ROOT_FLAG
} from '#shared/remote-runtime/orcad-lifecycle/orcad-stale-lock-reclaim'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/**
 * `apimes_studio_pns_ended <ns>`: 0 only when a same-boot lock's PID namespace is shown to have ended, the
 * guard's half of `orcadLockHolderPidNamespaceEnded` (the caller has already required matching
 * machine identities on the lock and here). It checks, failing closed on anything unreadable:
 * - this is a WSL guest (interop registration or WSL session env);
 * - the lock is on the same device as `/` (the distro's own disk, not a shared `wsl --mount` disk);
 * - this shell is in the distro instance's top-level PID namespace: a WSL `/init` session process
 *   (SessionLeader or Relay) is visible in /proc, and it and this shell each have one NSpid entry,
 *   so neither sits in a namespace nested below the /proc mount's;
 * - every process this uid owns that still exists is placed: by its namespace link, or, when that
 *   link is unreadable (ptrace denied, as for `systemd --user` on a systemd distro), by a single
 *   NSpid entry in its status, which puts it in this /proc's own namespace (ours, so not `<ns>`).
 *   Our own namespace is among the links, and none is `<ns>`. A namespace started below this one
 *   shows its processes here, so a live holder in a container started inside this instance is
 *   still seen.
 * Off WSL a foreign namespace may be one this cannot see (a container's host), so it never counts.
 * The second argument names the file whose device must be /'s (default: the orcad.lock).
 * `apimes_studio_owner_ns_ended <file> <boot line> <machine id>` applies the same rule to a launch-mutex owner file.
 */
export function posixEndedPidNamespaceShellFunction(host: RemoteHostPlatform): string[] {
  if (host.os === 'darwin') {
    return []
  }
  return [
    'apimes_studio_ns_top() { apimes_studio_nsv=$(sed -n "s/^NSpid:[[:space:]]*//p" "$1/status" 2>/dev/null); case "$apimes_studio_nsv" in "" | *[!0-9]*) return 1 ;; esac; }; ' +
      'apimes_studio_pns_ended() { apimes_studio_lkns=$1; { [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || [ -n "$WSL_DISTRO_NAME" ] || [ -n "$WSL_INTEROP" ]; } || return 1; ' +
      // Same device as /: a home shared on a `wsl --mount` disk can be another distro's too.
      'apimes_studio_ldev=$(stat -c %d "${2:-$apimes_studio_inst_lock}" 2>/dev/null); [ -n "$apimes_studio_ldev" ] && [ "$apimes_studio_ldev" = "$(stat -c %d / 2>/dev/null)" ] || return 1; ' +
      'apimes_studio_ns_top /proc/self || return 1; apimes_studio_ninit=0; set --; ' +
      'for apimes_studio_np in /proc/[0-9]*; do ' +
      'if [ "$apimes_studio_ninit" = 0 ] && read -r apimes_studio_nc 2>/dev/null < "$apimes_studio_np/comm"; then case "$apimes_studio_nc" in SessionLeader | "Relay("*")") ' +
      '[ "$(tr "\\000" "\\n" 2>/dev/null < "$apimes_studio_np/cmdline" | head -n 1)" = /init ] && apimes_studio_ns_top "$apimes_studio_np" && apimes_studio_ninit=1 ;; esac; fi; ' +
      // Why set --: positional words are split the same in sh and zsh; an unquoted list is not.
      '[ -O "$apimes_studio_np" ] && set -- "$@" "$apimes_studio_np/ns/pid"; done; ' +
      '[ "$apimes_studio_ninit" = 1 ] && [ "$#" -gt 0 ] || return 1; ' +
      // One ls reads every link. A link it could not read (ptrace denied, like `systemd --user`) is
      // judged by the world-readable status: one NSpid entry puts the process in this /proc's own
      // namespace, which is ours and not the lock's. Nested (2+ entries) or unreadable status keeps
      // the lock, unless the process has exited since the loop.
      'apimes_studio_nsl=$(ls -l "$@" 2>/dev/null); ' +
      'for apimes_studio_nl in "$@"; do case "$apimes_studio_nsl" in *" $apimes_studio_nl -> "*) ;; *) apimes_studio_nd=${apimes_studio_nl%/ns/pid}; apimes_studio_ns_top "$apimes_studio_nd" || { [ -e "$apimes_studio_nd" ] && return 1; } ;; esac; done; ' +
      'case "$apimes_studio_nsl" in *"pid:$apimes_studio_pns"*) ;; *) return 1 ;; esac; ' +
      'case "$apimes_studio_nsl" in *"pid:$apimes_studio_lkns"*) return 1 ;; esac; return 0; }; ' +
      // A launch-mutex owner file from a restarted instance on this kernel: line 1 is its boot/namespace identity, line 3 its machine id.
      'apimes_studio_owner_ns_ended() { [ -n "$apimes_studio_pns" ] && [ -n "$apimes_studio_lboot" ] && [ -n "$apimes_studio_lmid" ] && [ "$3" = "$apimes_studio_lmid" ] && [ "${2%:*}" = "${apimes_studio_lboot%:*}" ] || return 1; ' +
      'case "$2" in */?*) ;; *) return 1 ;; esac; [ "${2##*/}" != "$apimes_studio_pns" ] && apimes_studio_path_is_local "$1" && apimes_studio_pns_ended "${2##*/}" "$1"; };'
  ]
}

/**
 * `apimes_studio_lk_reclaimed`: the slot's own server proved that a same-boot lock's holder in another PID
 * namespace (a killed container) is dead, and cleared exactly the lock it checked. The guard asks it
 * instead of judging, so both agree, and no launch marker changes before that answer. Only a REFUSED
 * socket is worth asking about, and a Node slot without the command would start serving.
 */
export function posixReclaimEndedHolderShellFunction(host: RemoteHostPlatform): string[] {
  const reclaim = `${APIMES_DAEMON_RECLAIM_STALE_LOCK_FLAG} ${APIMES_DAEMON_STALE_LOCK_DATA_ROOT_FLAG} "$apimes_studio_ud" --yes`
  return host.os === 'darwin'
    ? []
    : [
        'apimes_studio_lk_reclaimed() { [ "${apimes_studio_leg_probe:-$apimes_studio_ns_probe}" = REFUSED ] || return 1; ' +
          `( unset BUN_BE_BUN BUN_OPTIONS; if [ -x "$apimes_studio_standalone" ]; then "$apimes_studio_standalone" ${reclaim}; ` +
          `else grep -qF -- ${APIMES_DAEMON_RECLAIM_STALE_LOCK_FLAG} "$apimes_studio_server" && apimes_studio_pick_rt && "$apimes_studio_runtime" "$apimes_studio_launcher" ${reclaim}; fi ) >/dev/null 2>&1 </dev/null; };`
      ]
}
