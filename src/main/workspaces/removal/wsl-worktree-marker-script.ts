import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_ORCA_GITDIR_LINE = [
  'apimes_studio_line=$(LC_ALL=C head -n 1 ./.git)',
  'apimes_studio_line="${apimes_studio_line%"${apimes_studio_line##*[![:space:]]}"}"',
  'case "$apimes_studio_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) apimes_studio_gitdir=${apimes_studio_line#*:}; apimes_studio_gitdir="${apimes_studio_gitdir#"${apimes_studio_gitdir%%[![:space:]]*}"}" ;; *) apimes_studio_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'apimes_studio_t=$1; apimes_studio_rm=$2; apimes_studio_mid=$3; apimes_studio_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_t" 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    "if apimes_studio_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$apimes_studio_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${apimes_studio_m#*#}" = "$apimes_studio_mid" ] || exit 4;',
    'apimes_studio_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'apimes_studio_line="${apimes_studio_line%"${apimes_studio_line##*[![:space:]]}"}";',
    'case "$apimes_studio_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) apimes_studio_gd=${apimes_studio_line#*:}; apimes_studio_gd="${apimes_studio_gd#"${apimes_studio_gd%%[![:space:]]*}"}" ;; *) apimes_studio_gd="" ;; esac;',
    '[ "$apimes_studio_gd" = "$apimes_studio_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$apimes_studio_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$apimes_studio_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'apimes_studio_t=$1; apimes_studio_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_t" 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against apimes_studio_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$apimes_studio_gitdir#$apimes_studio_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${apimes_studio_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `apimes_studio_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$apimes_studio_target" "$apimes_studio_root_meta" {} + || apimes_studio_find_status=$?;`,
        'apimes_studio_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target") || exit $? &&',
        'case "$apimes_studio_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$apimes_studio_cur_root" != "$apimes_studio_root_meta" ]; then exit 4; fi &&',
        "if apimes_studio_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$apimes_studio_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$apimes_studio_find_status" -ne 0 ]; then exit "$apimes_studio_find_status"; fi ;; *) printf \'%s\\n\' "$apimes_studio_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `apimes_studio_target=${target};`,
    'apimes_studio_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target") || exit $?;',
    'case "$apimes_studio_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$apimes_studio_target" || exit $?;',
    "apimes_studio_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$apimes_studio_pwd_meta" != "$apimes_studio_root_meta" ]; then exit 4; fi;',
    "if apimes_studio_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then apimes_studio_has_git=1;",
    "else case \"$apimes_studio_meta\" in *': No such file or directory'|*': Not a directory') apimes_studio_has_git=0 ;; *) printf '%s\\n' \"$apimes_studio_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$apimes_studio_has_git" = 1 ]; then',
    "case \"$apimes_studio_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'apimes_studio_rest=${apimes_studio_meta#*#} && apimes_studio_marker_id=${apimes_studio_rest%#*} && apimes_studio_marker_ino=${apimes_studio_rest#*#} &&',
    `${PARSE_ORCA_GITDIR_LINE} &&`,
    `if [ -z "$apimes_studio_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'apimes_studio_saved_gitdir=$apimes_studio_gitdir &&',
    `apimes_studio_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$apimes_studio_target" "$apimes_studio_root_meta" "$apimes_studio_marker_id" "$apimes_studio_saved_gitdir" {} + || apimes_studio_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$apimes_studio_target" "$apimes_studio_root_meta" "$apimes_studio_marker_id" "$apimes_studio_saved_gitdir" {} + || apimes_studio_find_status=$?; fi;`,
    'apimes_studio_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target") || exit $? &&',
    'case "$apimes_studio_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$apimes_studio_cur_root" != "$apimes_studio_root_meta" ]; then exit 4; fi &&',
    "if apimes_studio_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$apimes_studio_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${apimes_studio_after#*#}" != "$apimes_studio_marker_id" ]; then exit 4; fi &&',
    `${PARSE_ORCA_GITDIR_LINE} &&`,
    'if [ "$apimes_studio_gitdir" != "$apimes_studio_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$apimes_studio_find_status" -ne 0 ]; then exit "$apimes_studio_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$apimes_studio_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$apimes_studio_find_status" -ne 0 ]; then exit "$apimes_studio_find_status"; fi ;; *) printf \'%s\\n\' "$apimes_studio_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'apimes_studio_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target") || exit $?;',
    'case "$apimes_studio_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$apimes_studio_cur_root" != "$apimes_studio_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$apimes_studio_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$apimes_studio_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    'apimes_studio_after_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target" 2>/dev/null || true);',
    'if [ -n "$apimes_studio_after_root" ] && [ "$apimes_studio_after_root" != "$apimes_studio_root_meta" ]; then exit 4; fi;',
    'if [ -n "$(LC_ALL=C ls -A -- "$apimes_studio_target" 2>/dev/null)" ]; then exit 5; fi;',
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}
