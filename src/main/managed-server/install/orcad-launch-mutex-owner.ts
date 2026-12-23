import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/**
 * `apimes_studio_owner_gone`: 0 when the launch-mutex owner file being judged (`$apimes_studio_of`, PID
 * `$apimes_studio_lp`, lines `$apimes_studio_oh` boot, `$apimes_studio_os` start, `$apimes_studio_omid` machine, `$apimes_studio_oflk`
 * flock) provably has no live owner, so the guard may remove it.
 * - An owner of this instance (exact boot line) is judged by its PID and start time alone.
 * - An owner naming this boot and PID-namespace id under another PID 1 start (a restarted instance
 *   that got the ended namespace's id back) is judged by its PID first. If that proves nothing (the
 *   PID now names a process we can't signal, or no start time), the cross-instance rules still
 *   apply: a held flock, an ended namespace, an owner file older than this boot.
 * - Any other owner gets only the cross-instance rules.
 */
export function posixLaunchMutexOwnerGoneFunction(
  host: RemoteHostPlatform,
  fileMtimeExpr: (varName: string) => string
): string {
  const endedNamespace =
    host.os === 'darwin'
      ? []
      : [
          'apimes_studio_owner_ns_ended "$apimes_studio_of" "$apimes_studio_oh" "$apimes_studio_omid" && return 0;'
        ]
  return [
    'apimes_studio_owner_gone() {',
    'apimes_studio_omm=0; { { [ -n "$apimes_studio_lid" ] && [ "$apimes_studio_omid" = "$apimes_studio_lid" ]; } || { [ -z "$apimes_studio_lmid" ] && apimes_studio_path_is_local "$apimes_studio_of"; }; } && apimes_studio_omm=1;',
    'apimes_studio_oexact=0; { { [ -n "$apimes_studio_lboot" ] && [ "$apimes_studio_oh" = "$apimes_studio_lboot" ] && [ "$apimes_studio_omm" = 1 ]; } || { [ -z "$apimes_studio_lboot" ] && [ -z "$apimes_studio_oh" ] && apimes_studio_path_is_local "$apimes_studio_of"; }; } && apimes_studio_oexact=1;',
    'if [ "$apimes_studio_oexact" = 1 ] || { [ "$apimes_studio_omm" = 1 ] && apimes_studio_owner_here "$apimes_studio_oh"; }; then',
    'apimes_studio_pid_state "$apimes_studio_lp"; apimes_studio_lps=$?; [ "$apimes_studio_lps" -eq 1 ] && return 0;',
    'if [ "$apimes_studio_lps" -eq 0 ] && [ -n "$apimes_studio_os" ]; then apimes_studio_cs=$(apimes_studio_pstart "$apimes_studio_lp" 2>/dev/null); [ -n "$apimes_studio_cs" ] && [ "$apimes_studio_cs" != "$apimes_studio_os" ] && return 0; fi;',
    '[ "$apimes_studio_oexact" = 1 ] && return 1; fi;',
    // Kernel flock spans Linux PID namespaces: holding FD 9 proves a same-kernel local flock owner exited.
    '[ "$apimes_studio_flk" = flock ] && [ "$apimes_studio_oflk" = flock ] && [ -n "$apimes_studio_lboot" ] && [ "${apimes_studio_oh%:*}" = "${apimes_studio_lboot%:*}" ] && apimes_studio_path_is_local "$apimes_studio_of" && return 0;',
    // Without flock on both sides, a same-kernel owner from an ended WSL PID namespace is still provably gone; otherwise require reboot.
    ...endedNamespace,
    `apimes_studio_om=$(${fileMtimeExpr('apimes_studio_of')});`,
    'case "$apimes_studio_om:$apimes_studio_bt" in [0-9]*:[0-9]*) [ "$apimes_studio_om" -lt "$apimes_studio_bt" ] && apimes_studio_path_is_local "$apimes_studio_of" && return 0 ;; esac; return 1; };'
  ].join(' ')
}
