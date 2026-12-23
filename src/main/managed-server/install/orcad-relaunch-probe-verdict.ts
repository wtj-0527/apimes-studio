import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Seconds a lock with no endpoint metadata must have stood: a live orcad starting up publishes well within it. */
export const APIMES_DAEMON_UNPUBLISHED_LOCK_MIN_AGE_SECONDS = 30

/** The data-root probe's known answers; the guard maps anything else to OTHER before it reaches stdout. */
export const APIMES_DAEMON_PROBE_ANSWERS =
  'CLEAN | REFUSED | MISSING_SOCK | BAD_META | BUSY | UNKNOWN'

/**
 * Case arms that set `apimes_studio_local_reboot=1` when the data-root probe proves a slot whose PID marker
 * names another boot or PID namespace has no live owner. Any other answer keeps the guard closed.
 * MISSING_SOCK and BAD_META are what an orcad killed mid-start or mid-stop leaves (orcad.lock with
 * no or stale endpoint metadata). Like REFUSED they need that lock's holder proven dead, and the
 * lock must name its PID namespace so the holder is never looked up in ours by PID alone.
 */
export function posixRelaunchProbeVerdictCases(
  host: RemoteHostPlatform,
  fileMtimeExpr: (varName: string) => string
): string {
  const lockHolderDead =
    'apimes_studio_path_is_local "$apimes_studio_inst_lock" && apimes_studio_inst_lock_dead'
  const oldLock =
    `apimes_studio_bm_mt=$(${fileMtimeExpr('apimes_studio_inst_lock')}) && case "$apimes_studio_bm_mt" in [0-9]*) ` +
    `[ "$(($(date +%s) - apimes_studio_bm_mt))" -gt ${APIMES_DAEMON_UNPUBLISHED_LOCK_MIN_AGE_SECONDS} ] ;; *) false ;; esac`
  // REFUSED also passes with no orcad.lock; the others need a named, dead holder (and BAD_META an old lock).
  const linuxOnly =
    host.os === 'darwin'
      ? ''
      : 'REFUSED | MISSING_SOCK | BAD_META) [ "$apimes_studio_is_local_fs" = 1 ] && [ "$apimes_studio_data_root_owned" = 1 ] && ' +
        `if [ -e "$apimes_studio_inst_lock" ]; then ${lockHolderDead} && { [ "$apimes_studio_ns_probe" = REFUSED ] || { [ -n "$(apimes_studio_jstr linuxPidNs "$apimes_studio_inst_lock")" ] && ` +
        `{ [ "$apimes_studio_ns_probe" = MISSING_SOCK ] || { ${oldLock}; }; }; }; }; else [ "$apimes_studio_ns_probe" = REFUSED ]; fi && apimes_studio_local_reboot=1 ;; `
  const clean =
    'CLEAN) [ "$apimes_studio_data_root_owned" = 1 ] && { apimes_studio_rfile_ready || { [ "$apimes_studio_flk" = flock ] && [ "$apimes_studio_is_local_fs" = 1 ] && [ -n "$apimes_studio_lboot" ] && [ "${apimes_studio_pb%:*}" = "${apimes_studio_lboot%:*}" ] && { [ "$apimes_studio_pb_st" = pre:flock ] || case "$apimes_studio_pm_mt" in [0-9]*) [ "$(($(date +%s) - apimes_studio_pm_mt))" -ge 300 ] ;; *) false ;; esac; }; }; } && apimes_studio_local_reboot=1 ;;'
  return `${linuxOnly}${clean}`
}
