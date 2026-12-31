import { quotePosixShell } from '../launch/shell-argument-quoting'

export type PosixCommandPathLookupTarget =
  | { kind: 'literal'; value: string }
  | { kind: 'shell-variable'; name: string }

const SHELL_VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export type PosixCommandPathLookupOptions = {
  /** Skip Windows-mounted PATH entries during WSL search, not after the first hit: otherwise a Windows CLI masks a later guest CLI.
   * Use mount metadata, not /mnt spelling, because automount roots vary and ordinary Linux may use /mnt. */
  skipWindowsMountDirs?: boolean
  /** Test seam: the mount table read for `skipWindowsMountDirs`. */
  mountTable?: string
}

export function buildPosixCommandPathLookupScript(
  target: PosixCommandPathLookupTarget,
  options: PosixCommandPathLookupOptions = {}
): string {
  const commandAssignment = buildCommandAssignment(target)
  // Recognize drvfs/9p/virtiofs independent of mount root. Cache the table once per shell with ${x+set}, including empty results:
  // callers loop over every agent, and one awk fork each previously spent 36 probes’ 10s budget.
  // Builtins only: minimal distros ship no awk (#65477).
  const mountPrelude = options.skipWindowsMountDirs
    ? [
        `[ "\${_apimes_studio_win_mounts+set}" = set ] || { _apimes_studio_win_mounts=; while IFS=' ' read -r _apimes_studio_mount_source _apimes_studio_mount_dir _apimes_studio_mount_type _apimes_studio_mount_rest; do case "$_apimes_studio_mount_type" in drvfs | 9p | virtiofs) _apimes_studio_win_mounts="\${_apimes_studio_win_mounts}\${_apimes_studio_win_mounts:+ }$_apimes_studio_mount_dir" ;; esac; done < ${quotePosixShell(options.mountTable ?? '/proc/mounts')}; } 2>/dev/null || :`
      ]
    : []
  const skipMountComponent = options.skipWindowsMountDirs
    ? [
        '      _apimes_studio_win_rest=$_apimes_studio_win_mounts',
        '      while [ -n "$_apimes_studio_win_rest" ]; do',
        '        case "$_apimes_studio_win_rest" in',
        "          *' '*)",
        '            _apimes_studio_win_mount=${_apimes_studio_win_rest%% *}',
        '            _apimes_studio_win_rest=${_apimes_studio_win_rest#* }',
        '            ;;',
        '          *)',
        '            _apimes_studio_win_mount=$_apimes_studio_win_rest',
        '            _apimes_studio_win_rest=',
        '            ;;',
        '        esac',
        '        case "$_apimes_studio_lookup_component/" in',
        '          "$_apimes_studio_win_mount"/*) _apimes_studio_lookup_component=; break ;;',
        '        esac',
        '      done',
        '      if [ -z "$_apimes_studio_lookup_component" ]; then',
        '        [ -n "$_apimes_studio_lookup_has_more" ] || break',
        '        continue',
        '      fi'
      ]
    : []
  // Shell command resolution can be masked by aliases, functions, and builtins, so inspect PATH.
  return [
    `_apimes_studio_lookup_command=${commandAssignment}`,
    'resolved=',
    ...mountPrelude,
    'case "$_apimes_studio_lookup_command" in',
    '  */*)',
    '    case "$_apimes_studio_lookup_command" in',
    '      /*) _apimes_studio_lookup_candidate=$_apimes_studio_lookup_command ;;',
    '      *) _apimes_studio_lookup_candidate=${PWD%/}/$_apimes_studio_lookup_command ;;',
    '    esac',
    '    if [ -x "$_apimes_studio_lookup_candidate" ] && [ ! -d "$_apimes_studio_lookup_candidate" ]; then',
    '      resolved=$_apimes_studio_lookup_candidate',
    '    fi',
    '    ;;',
    '  *)',
    '    _apimes_studio_lookup_remaining=${PATH-}',
    '    while :; do',
    '      case "$_apimes_studio_lookup_remaining" in',
    '        *:*)',
    '          _apimes_studio_lookup_component=${_apimes_studio_lookup_remaining%%:*}',
    '          _apimes_studio_lookup_remaining=${_apimes_studio_lookup_remaining#*:}',
    '          _apimes_studio_lookup_has_more=1',
    '          ;;',
    '        *)',
    '          _apimes_studio_lookup_component=$_apimes_studio_lookup_remaining',
    '          _apimes_studio_lookup_has_more=',
    '          ;;',
    '      esac',
    ...skipMountComponent,
    '      [ -n "$_apimes_studio_lookup_component" ] || _apimes_studio_lookup_component=.',
    '      case "$_apimes_studio_lookup_component" in',
    '        /*) _apimes_studio_lookup_candidate=$_apimes_studio_lookup_component/$_apimes_studio_lookup_command ;;',
    '        *) _apimes_studio_lookup_candidate=${PWD%/}/$_apimes_studio_lookup_component/$_apimes_studio_lookup_command ;;',
    '      esac',
    '      if [ -x "$_apimes_studio_lookup_candidate" ] && [ ! -d "$_apimes_studio_lookup_candidate" ]; then',
    '        resolved=$_apimes_studio_lookup_candidate',
    '        break',
    '      fi',
    '      [ -n "$_apimes_studio_lookup_has_more" ] || break',
    '    done',
    '    ;;',
    'esac'
  ].join('\n')
}

function buildCommandAssignment(target: PosixCommandPathLookupTarget): string {
  if (target.kind === 'literal') {
    return quotePosixShell(target.value)
  }
  if (!SHELL_VARIABLE_NAME_PATTERN.test(target.name)) {
    throw new Error(`Invalid shell variable name: ${target.name}`)
  }
  return `\${${target.name}-}`
}
