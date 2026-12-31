import {
  MAX_GITFILE_BYTES,
  parseGitdirMarkerPayload
} from '#shared/git/metadata/gitdir-marker-payload'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import type {
  CheckoutMarkerState,
  RemoveLocalWorktreeMarkerOptions
} from './local-worktree-filesystem'

const WSL_MARKER_LINE_BYTES = 8192

function readMarkerLine(file: string): string {
  // Numeric bytes keep NUL visible across shells. Git strips trailing CRs before using the path.
  const bytes = `LC_ALL=C od -An -v -tu1 -N ${MAX_GITFILE_BYTES} -- ${file}`
  const firstLine = [
    '$1 == "ok" { ok=1; next }',
    '{ for (i=1; i<=NF; i++) {',
    'if ($i==10) { ok=1; exit }',
    'if ($i==0 || (++n>limit && $i!=13)) { bad=ok=1; exit }',
    'if (n<=limit) line=line sprintf("%c",$i)',
    '} }',
    'END { if (!ok) exit 4; if (!bad) printf "%s",line }'
  ].join(' ')
  return `apimes_studio_line=$({ ${bytes} && echo ok; } | LC_ALL=C awk -v limit=${WSL_MARKER_LINE_BYTES} '${firstLine}')`
}

export function wslCheckoutMetadataRead(target: string): string {
  const stat = `LC_ALL=C stat -Lc '%F#%d:%i#%z#%s' -- ${target}`
  // Only the first lookup can prove a missing backlink.
  return [
    `apimes_studio_meta=$(${stat}) || exit $?`,
    "case \"$apimes_studio_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac",
    `[ "\${apimes_studio_meta##*#}" -le ${MAX_GITFILE_BYTES} ]`,
    `LC_ALL=C head -c ${MAX_GITFILE_BYTES} -- ${target}`,
    `[ "$apimes_studio_meta" = "$(${stat})" ] || exit 4`
  ].join(' && ')
}

const PARSE_ORCA_GITDIR_LINE = [
  readMarkerLine('./.git'),
  // Shell patterns stall on long runs of padding.
  'case "$apimes_studio_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) apimes_studio_gitdir=$(printf \'%s\\n\' "${apimes_studio_line#*:}" | LC_ALL=C sed \'s/^[[:space:]]*//;s/\\([^[:space:]]\\)[[:space:]]*$/\\1/\') ;; *) apimes_studio_gitdir="" ;; esac'
].join(' && ')

const CHECK_MARKER_UNCHANGED =
  '[ "$(LC_ALL=C stat -c "%F#%d:%i#%z#%s" -- ./.git)" = "$apimes_studio_seen" ] || exit 4;'

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'apimes_studio_t=$1; apimes_studio_rm=$2; apimes_studio_mid=$3; apimes_studio_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_t" 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$apimes_studio_rm" ] || exit 4;',
    "if apimes_studio_m=$(LC_ALL=C stat -c '%F#%d:%i#%z#%s' -- ./.git 2>&1); then",
    "case \"$apimes_studio_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    `[ "\${apimes_studio_m##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'apimes_studio_seen=$apimes_studio_m; apimes_studio_m=${apimes_studio_m%#*#*};',
    '[ "${apimes_studio_m#*#}" = "$apimes_studio_mid" ] || exit 4;',
    `${PARSE_ORCA_GITDIR_LINE} || exit 4;`,
    '[ "$apimes_studio_gitdir" = "$apimes_studio_sgd" ] || exit 4;',
    CHECK_MARKER_UNCHANGED,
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
    "if apimes_studio_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i#%z#%s' -- ./.git 2>&1); then apimes_studio_has_git=1;",
    "else case \"$apimes_studio_meta\" in *': No such file or directory'|*': Not a directory') apimes_studio_has_git=0 ;; *) printf '%s\\n' \"$apimes_studio_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$apimes_studio_has_git" = 1 ]; then',
    "case \"$apimes_studio_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    `[ "\${apimes_studio_meta##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'apimes_studio_meta=${apimes_studio_meta%#*#*};',
    'apimes_studio_rest=${apimes_studio_meta#*#} && apimes_studio_marker_id=${apimes_studio_rest%#*} && apimes_studio_marker_ino=${apimes_studio_rest#*#} &&',
    `${PARSE_ORCA_GITDIR_LINE} || exit 4;`,
    `if [ -z "$apimes_studio_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'apimes_studio_saved_gitdir=$apimes_studio_gitdir &&',
    `apimes_studio_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$apimes_studio_target" "$apimes_studio_root_meta" "$apimes_studio_marker_id" "$apimes_studio_saved_gitdir" {} + || apimes_studio_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$apimes_studio_target" "$apimes_studio_root_meta" "$apimes_studio_marker_id" "$apimes_studio_saved_gitdir" {} + || apimes_studio_find_status=$?; fi;`,
    'apimes_studio_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$apimes_studio_target") || exit $? &&',
    'case "$apimes_studio_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$apimes_studio_cur_root" != "$apimes_studio_root_meta" ]; then exit 4; fi &&',
    "if apimes_studio_after=$(LC_ALL=C stat -c '%F#%d:%i#%z#%s' -- ./.git 2>&1); then",
    "case \"$apimes_studio_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    `[ "\${apimes_studio_after##*#}" -le ${MAX_GITFILE_BYTES} ] || exit 4;`,
    'apimes_studio_seen=$apimes_studio_after; apimes_studio_after=${apimes_studio_after%#*#*};',
    'if [ "${apimes_studio_after#*#}" != "$apimes_studio_marker_id" ]; then exit 4; fi &&',
    `${PARSE_ORCA_GITDIR_LINE} || exit 4;`,
    'if [ "$apimes_studio_gitdir" != "$apimes_studio_saved_gitdir" ]; then exit 4; fi &&',
    CHECK_MARKER_UNCHANGED,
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

const VERIFY_ADMIN_BACKLINK = [
  'apimes_studio_file="$apimes_studio_admin/gitdir" &&',
  '[ -f "$apimes_studio_file" ] && [ ! -L "$apimes_studio_file" ] && [ "$(stat -c "%s" -- "$apimes_studio_file")" -le 4096 ] &&',
  'apimes_studio_back=$(head -n 1 -- "$apimes_studio_file") &&',
  'case "$apimes_studio_back" in /*) ;; *) apimes_studio_back="$apimes_studio_admin/$apimes_studio_back" ;; esac &&',
  '[ "${apimes_studio_back##*/}" = .git ] &&',
  '[ "${apimes_studio_git%/*}" -ef "${apimes_studio_back%/*}" ] &&'
]

// An archive hook can restore a git-annex symlink. Only this checkout's own admin directory qualifies.
export const wslArchiveSymlinkMarker = [
  "'symbolic link#'*)",
  'apimes_studio_admin=$(CDPATH= cd -P -- "$apimes_studio_git" && pwd -P) &&',
  'apimes_studio_id=$(stat -c "%d:%i" -- "$apimes_studio_admin") &&',
  ...VERIFY_ADMIN_BACKLINK,
  '[ "$(LC_ALL=C stat -c "%F#%d:%i#%i#%z#%s" -- "$apimes_studio_git")" = "$apimes_studio_meta" ] &&',
  '[ "$(stat -Lc "%d:%i" -- "$apimes_studio_git")" = "$apimes_studio_id" ] &&',
  'printf "file:symlink:%s\\ngitdir: %s\\n" "$apimes_studio_id" "$apimes_studio_admin" || printf "other\\n" ;;'
].join(' ')

export function wslAdminIdentityScript(target: string, gitdir: string): string {
  return [
    `CDPATH= cd -P -- ${target}`,
    `apimes_studio_admin=$(CDPATH= cd -P -- ${quotePosixShell(gitdir)} && pwd -P)`,
    'apimes_studio_id=$(stat -c "%d:%i" -- "$apimes_studio_admin")',
    'printf "%s#symlink:%s\\n" "$apimes_studio_admin" "$apimes_studio_id"'
  ].join(' && ')
}

export const WSL_MARKER_READ_EXIT_1 = 7
export const WSL_MARKER_READ_EXIT_OTHER = 8

export function parseWslCheckoutMarkerOutput(stdout: string): CheckoutMarkerState {
  const newline = stdout.indexOf('\n')
  const header = (newline === -1 ? stdout : stdout.slice(0, newline)).replace(/\r$/, '')
  if (header === 'absent') {
    return { kind: 'absent' }
  }
  if (!header.startsWith('file:')) {
    return { kind: 'other' }
  }
  const ino = header.slice('file:'.length).trim()
  const rest = newline === -1 ? '' : stdout.slice(newline + 1)
  const gitdir = parseGitdirMarkerPayload(rest)
  return ino && gitdir ? { kind: 'file', identity: `${gitdir}#${ino}` } : { kind: 'other' }
}

export function wslCheckoutMarkerReadBody(recognizeAnnexLink = false): string {
  return [
    'apimes_studio_meta=$(LC_ALL=C stat -c \'%F#%d:%i#%i#%z#%s\' -- "$apimes_studio_git") &&',
    'case "$apimes_studio_meta" in',
    ...(recognizeAnnexLink ? [wslArchiveSymlinkMarker] : []),
    "'regular file#'*|'regular empty file#'*)",
    `if [ "\${apimes_studio_meta##*#}" -gt ${MAX_GITFILE_BYTES} ]; then printf 'other\\n'; else`,
    'apimes_studio_rest=${apimes_studio_meta#*#};',
    'apimes_studio_rest=${apimes_studio_rest%#*#*};',
    'apimes_studio_ino=${apimes_studio_rest#*#};',
    `${readMarkerLine('"$apimes_studio_git"')} &&`,
    'apimes_studio_after=$(LC_ALL=C stat -c \'%F#%d:%i#%i#%z#%s\' -- "$apimes_studio_git" || exit 4) &&',
    'if [ "$apimes_studio_after" = "$apimes_studio_meta" ]; then printf \'file:%s\\n%s\\n\' "$apimes_studio_ino" "$apimes_studio_line"; else printf \'other\\n\'; fi; fi ;;',
    "*) printf 'other\\n' ;;",
    'esac'
  ].join(' ')
}

export function wslUnlockedWorktreeScript(
  repo: string,
  checkout: string,
  gitdir: string,
  common?: string,
  options?: { includeMarker?: boolean; recognizeAnnexLink?: boolean }
): string {
  const unlockedBranch = options?.includeMarker
    ? [
        "printf 'unlocked\\n';",
        `{ ${wslCheckoutMarkerReadBody(options.recognizeAnnexLink)}; } || { apimes_studio_rc=$?; [ "$apimes_studio_rc" -eq 1 ] && exit ${WSL_MARKER_READ_EXIT_1}; exit ${WSL_MARKER_READ_EXIT_OTHER}; }`
      ].join(' ')
    : 'printf unlocked'
  return [
    `apimes_studio_worktrees=${common ?? `${repo}/.git`}/worktrees;`,
    // Resolve bare, linked and separate Git directories inside the same WSL invocation.
    'if [ ! -d "$apimes_studio_worktrees" ]; then',
    `CDPATH= cd -P -- ${repo} &&`,
    'apimes_studio_common=$(unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE; git rev-parse --git-common-dir) || { printf resolve-common; exit 0; };',
    '[ -n "$apimes_studio_common" ] &&',
    'apimes_studio_worktrees=$(CDPATH= cd -P -- "$apimes_studio_common/worktrees" && pwd -P) || exit 1; fi;',
    `apimes_studio_git=${checkout}/.git &&`,
    `apimes_studio_admin=$(CDPATH= cd -P -- ${checkout} && CDPATH= cd -P -- ${quotePosixShell(gitdir)} && pwd -P) &&`,
    '[ "${apimes_studio_admin%/*}" -ef "$apimes_studio_worktrees" ] &&',
    ...VERIFY_ADMIN_BACKLINK,
    'if apimes_studio_lock=$(LC_ALL=C stat -c %F -- "$apimes_studio_admin/locked" 2>&1); then printf locked; exit 0; fi || exit 1;',
    `case "$apimes_studio_lock" in *': No such file or directory') ${unlockedBranch} ;; *) exit 1 ;; esac`
  ].join(' ')
}
