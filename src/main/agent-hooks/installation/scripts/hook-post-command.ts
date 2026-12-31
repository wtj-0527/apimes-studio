import type { AgentHookSource } from '#shared/agent-hook-listener/transport/agent-hook-relay'
import { APIMES_STUDIO_HOOK_RAW_JSON_TRANSPORT } from '#shared/agent-hook-listener/configuration/agent-hook-types'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '#shared/agent-hook-listener/transport/agent-hook-spool'
import {
  escapeCurlConfigValueLines,
  posixCurlCommand,
  resolveCurlFdLine,
  resolveEndpointCurlConfigLines
} from './posix-hook-curl-config'
import { orcaHeaderName } from '../../../../shared/branding/apimes-machine-names'

export { buildPosixFormHookPostCommand } from './posix-hook-curl-config'

const PACK_HOOK_METADATA = `printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s' "$APIMES_STUDIO_PANE_KEY" "$APIMES_STUDIO_TAB_ID" "$APIMES_STUDIO_AGENT_LAUNCH_TOKEN" "$APIMES_STUDIO_WORKTREE_ID" "$APIMES_STUDIO_AGENT_HOOK_ENV" "$APIMES_STUDIO_AGENT_HOOK_VERSION" | base64 | tr -d '\\n'`

/** Defines the pane's file in the endpoint's metadata cache: `apimes_studio_hook_cache_file` names it,
 *  `apimes_studio_hook_cache_read` reads its two lines (packed header, agent process) and `apimes_studio_hook_cache_write`
 *  replaces it; and `apimes_studio_hook_pack_metadata`, which reuses the packed header and sibling `.curl` config
 *  while every input matches. */
export function buildPosixHookMetadataCacheLines(): string[] {
  return [
    'apimes_studio_hook_cache_file() {',
    '  apimes_studio_hook_cache_path=',
    // A stale variable must not create state for an absent Orca installation.
    '  [ -r "${APIMES_STUDIO_AGENT_HOOK_ENDPOINT:-}" ] || return 1',
    '  apimes_studio_hook_cache_id=$APIMES_STUDIO_PANE_KEY',
    // Name it like the spool file, which may sit on a Windows drive under WSL.
    '  while :; do case "$apimes_studio_hook_cache_id" in *[/:]*) apimes_studio_hook_cache_id="${apimes_studio_hook_cache_id%%[/:]*}_${apimes_studio_hook_cache_id#*[/:]}" ;; *) break ;; esac; done',
    `  apimes_studio_hook_cache_path="\${APIMES_STUDIO_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}/pane-$apimes_studio_hook_cache_id"`,
    '}',
    // Older scripts read only the first line, and rewrite the file without the second.
    'apimes_studio_hook_cache_read() {',
    '  apimes_studio_hook_cache_line= apimes_studio_hook_cache_agent=',
    '  [ -r "$apimes_studio_hook_cache_path" ] || return 0',
    '  { IFS= read -r apimes_studio_hook_cache_line; IFS= read -r apimes_studio_hook_cache_agent; } 2>/dev/null < "$apimes_studio_hook_cache_path"',
    '}',
    'apimes_studio_hook_cache_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 0',
    '  umask 077',
    // Rename so a concurrent event never reads half a line; a failed write must not leave the old lines.
    // `true`, not `:`: a failed redirect on a special builtin exits a POSIX shell.
    `  printf '%s\\n' "$2" \${3:+"$3"} 2>/dev/null > "$1.$$" && mv -f "$1.$$" "$1" 2>/dev/null || { true 2>/dev/null > "$1"; [ ! -e "$1.$$" ] || rm -f "$1.$$" 2>/dev/null; }`,
    '}',
    'apimes_studio_hook_meta_curl_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 1',
    '  umask 077',
    // Keep packed metadata (which embeds launchToken) in an owner-only curl config off argv.
    `  printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Meta')}: %s"\\n' "$2" 2>/dev/null > "$1.curl.$$" && mv -f "$1.curl.$$" "$1.curl" 2>/dev/null || { rm -f "$1.curl" "$1.curl.$$" 2>/dev/null; return 1; }`,
    '}',
    'apimes_studio_hook_pack_metadata() {',
    // Length prefixes keep different inputs from forming the same key.
    '  apimes_studio_hook_meta_key="${#APIMES_STUDIO_PANE_KEY}:$APIMES_STUDIO_PANE_KEY ${#APIMES_STUDIO_TAB_ID}:$APIMES_STUDIO_TAB_ID ${#APIMES_STUDIO_AGENT_LAUNCH_TOKEN}:$APIMES_STUDIO_AGENT_LAUNCH_TOKEN ${#APIMES_STUDIO_WORKTREE_ID}:$APIMES_STUDIO_WORKTREE_ID ${#APIMES_STUDIO_AGENT_HOOK_ENV}:$APIMES_STUDIO_AGENT_HOOK_ENV ${#APIMES_STUDIO_AGENT_HOOK_VERSION}:$APIMES_STUDIO_AGENT_HOOK_VERSION"',
    '  apimes_studio_hook_meta_file= apimes_studio_hook_meta_curl= apimes_studio_hook_cache_agent=',
    '  if apimes_studio_hook_cache_file; then',
    '    apimes_studio_hook_meta_file=$apimes_studio_hook_cache_path',
    '    apimes_studio_hook_cache_read',
    '    apimes_studio_hook_metadata=${apimes_studio_hook_cache_line%% *}',
    '    if [ -n "$apimes_studio_hook_metadata" ] && [ "${apimes_studio_hook_cache_line#* }" = "$apimes_studio_hook_meta_key" ]; then',
    '      apimes_studio_hook_meta_curl_line=',
    '      [ ! -r "$apimes_studio_hook_meta_file.curl" ] || { IFS= read -r apimes_studio_hook_meta_curl_line; } 2>/dev/null < "$apimes_studio_hook_meta_file.curl"',
    `      if [ "$apimes_studio_hook_meta_curl_line" = "header = \\"${orcaHeaderName('X-Orca-Agent-Hook-Meta')}: $apimes_studio_hook_metadata\\"" ] || apimes_studio_hook_meta_curl_write "$apimes_studio_hook_meta_file" "$apimes_studio_hook_metadata"; then`,
    '        apimes_studio_hook_meta_curl="$apimes_studio_hook_meta_file.curl"',
    '      fi',
    '      return 0',
    '    fi',
    '  fi',
    `  apimes_studio_hook_metadata=$(${PACK_HOOK_METADATA}) && [ -n "$apimes_studio_hook_metadata" ] || return 1`,
    '  if [ -n "$apimes_studio_hook_meta_file" ]; then',
    // Write .curl before the cache key so a concurrent hit on the new key never observes an older .curl.
    '    if apimes_studio_hook_meta_curl_write "$apimes_studio_hook_meta_file" "$apimes_studio_hook_metadata"; then',
    '      apimes_studio_hook_meta_curl="$apimes_studio_hook_meta_file.curl"',
    '    fi',
    '    apimes_studio_hook_cache_write "$apimes_studio_hook_meta_file" "$apimes_studio_hook_metadata $apimes_studio_hook_meta_key" "$apimes_studio_hook_cache_agent"',
    '  fi',
    '  return 0',
    '}'
  ]
}

type PosixAgentHookPostOptions = {
  curlCommand?: string
  indent?: string
  decisionHeaderVar?: string
  /** Take the header from `buildPosixHookMetadataCacheLines` instead of packing it every event. */
  cachedMetadata?: boolean
  /** Convert -K config paths via wslpath when curlCommand may resolve to Windows curl.exe under WSL. */
  windowsCurlFallback?: boolean
}

export function buildPosixAgentHookPostCommand(
  source: AgentHookSource,
  options: PosixAgentHookPostOptions = {}
): string[] {
  const rawCurlCommand = options.curlCommand ?? 'curl'
  const curlCommand = posixCurlCommand(rawCurlCommand)
  const indent = options.indent ?? '  '
  // Only Claude's and Codex's scripts capture this; the host checks the attachment before trusting it.
  const tmux = source === 'claude' || source === 'codex'
  // Names the decision format the script prints; absent, Orca never waits on plugins.
  const decisionLine = options.decisionHeaderVar
    ? `-H "${orcaHeaderName('X-Orca-Hook-Decision')}: \${${options.decisionHeaderVar}:-}" \\`
    : null
  const url =
    source === 'claude'
      ? `"http://127.0.0.1:\${APIMES_STUDIO_AGENT_HOOK_PORT}\${APIMES_STUDIO_CUSTOM_HOOK_PATH:-/hook/${source}}"`
      : `"http://127.0.0.1:\${APIMES_STUDIO_AGENT_HOOK_PORT}/hook/${source}"`
  const packMetadata = options.cachedMetadata
    ? ['  apimes_studio_hook_pack_metadata && {']
    : [
        `  apimes_studio_hook_metadata=$(${PACK_HOOK_METADATA}) &&`,
        '  [ -n "$apimes_studio_hook_metadata" ] && {'
      ]

  const rawJsonInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/json" \\`,
    `${lineIndent}${indent}-H "${orcaHeaderName('X-Orca-Agent-Hook-Meta-Encoding')}: base64" \\`,
    `${lineIndent}${indent}-H "${orcaHeaderName('X-Orca-Agent-Process')}: \${apimes_studio_agent_process:-}" \\`,
    ...(tmux
      ? [
          `${lineIndent}${indent}-H "${orcaHeaderName('X-Orca-Tmux-Pane')}: \${apimes_studio_tmux_pane:-}" \\`
        ]
      : []),
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-binary @-${suffix}`
  ]

  const formInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/x-www-form-urlencoded" \\`,
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-urlencode "paneKey=\${APIMES_STUDIO_PANE_KEY}" \\`,
    `${lineIndent}${indent}--data-urlencode "tabId=\${APIMES_STUDIO_TAB_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "worktreeId=\${APIMES_STUDIO_WORKTREE_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "env=\${APIMES_STUDIO_AGENT_HOOK_ENV}" \\`,
    `${lineIndent}${indent}--data-urlencode "version=\${APIMES_STUDIO_AGENT_HOOK_VERSION}" \\`,
    `${lineIndent}${indent}--data-urlencode "agentProcess=\${apimes_studio_agent_process:-}" \\`,
    ...(tmux
      ? [`${lineIndent}${indent}--data-urlencode "tmuxPane=\${apimes_studio_tmux_pane:-}" \\`]
      : []),
    `${lineIndent}${indent}--data-urlencode "payload@-"${suffix}`
  ]

  const rawJsonWindowsBranch = options.windowsCurlFallback
    ? [
        `    case ${rawCurlCommand} in`,
        '      (*.exe)',
        '        apimes_studio_win_tok_cfg= apimes_studio_win_meta_cfg= apimes_studio_win_tmp_cfg=',
        '        [ -z "$apimes_studio_hook_token_cfg" ] || apimes_studio_win_tok_cfg=$(wslpath -w "$apimes_studio_hook_token_cfg" 2>/dev/null || true)',
        '        [ -z "${apimes_studio_hook_meta_curl:-}" ] || [ ! -r "$apimes_studio_hook_meta_curl" ] || apimes_studio_win_meta_cfg=$(wslpath -w "$apimes_studio_hook_meta_curl" 2>/dev/null || true)',
        '        if [ -n "$apimes_studio_win_tok_cfg" ] && [ -n "$apimes_studio_win_meta_cfg" ]; then',
        ...rawJsonInvoke(
          ['-K "$apimes_studio_win_tok_cfg"', '-K "$apimes_studio_win_meta_cfg"'],
          '          '
        ),
        '        else',
        ...escapeCurlConfigValueLines(
          'apimes_studio_curl_tok',
          '"$APIMES_STUDIO_AGENT_HOOK_TOKEN"',
          '          '
        ),
        '          umask 077',
        '          apimes_studio_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.apimes-studio-hook-curl.XXXXXX" 2>/dev/null) &&',
        `          printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %s"\\nheader = "${orcaHeaderName('X-Orca-Agent-Hook-Meta')}: %s"\\n' "$apimes_studio_curl_tok" "$apimes_studio_hook_metadata" > "$apimes_studio_win_tmp_cfg" 2>/dev/null &&`,
        '          apimes_studio_win_tmp_path=$(wslpath -w "$apimes_studio_win_tmp_cfg" 2>/dev/null) &&',
        ...rawJsonInvoke(['-K "$apimes_studio_win_tmp_path"'], '          '),
        '          apimes_studio_win_rc=$?',
        '          [ -z "$apimes_studio_win_tmp_cfg" ] || rm -f "$apimes_studio_win_tmp_cfg" 2>/dev/null || :',
        '          (exit "$apimes_studio_win_rc")',
        '        fi',
        '        ;;',
        '      (*)'
      ]
    : []

  const rawJsonPosixIndent = options.windowsCurlFallback ? '        ' : '    '
  const rawJsonPosixBody = options.cachedMetadata
    ? [
        `${rawJsonPosixIndent}if [ -n "$apimes_studio_hook_token_cfg" ] && [ -n "\${apimes_studio_hook_meta_curl:-}" ] && [ -r "$apimes_studio_hook_meta_curl" ]; then`,
        ...rawJsonInvoke(
          ['-K "$apimes_studio_hook_token_cfg"', '-K "$apimes_studio_hook_meta_curl"'],
          `${rawJsonPosixIndent}  `
        ),
        `${rawJsonPosixIndent}else`,
        resolveCurlFdLine(`${rawJsonPosixIndent}  `),
        ...escapeCurlConfigValueLines(
          'apimes_studio_curl_tok',
          '"$APIMES_STUDIO_AGENT_HOOK_TOKEN"',
          `${rawJsonPosixIndent}  `
        ),
        ...rawJsonInvoke(
          ['-K "$apimes_studio_curl_fd"'],
          `${rawJsonPosixIndent}  `,
          `printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %s"\\nheader = "${orcaHeaderName('X-Orca-Agent-Hook-Meta')}: %s"\\n' "$apimes_studio_curl_tok" "$apimes_studio_hook_metadata" | { `,
          '; } 3<&0'
        ),
        `${rawJsonPosixIndent}fi`
      ]
    : [
        resolveCurlFdLine(rawJsonPosixIndent),
        ...escapeCurlConfigValueLines(
          'apimes_studio_curl_tok',
          '"$APIMES_STUDIO_AGENT_HOOK_TOKEN"',
          rawJsonPosixIndent
        ),
        ...rawJsonInvoke(
          ['-K "$apimes_studio_curl_fd"'],
          rawJsonPosixIndent,
          `printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %s"\\nheader = "${orcaHeaderName('X-Orca-Agent-Hook-Meta')}: %s"\\n' "$apimes_studio_curl_tok" "$apimes_studio_hook_metadata" | { `,
          '; } 3<&0'
        )
      ]

  const formWindowsBranch = options.windowsCurlFallback
    ? [
        `  case ${rawCurlCommand} in`,
        '    (*.exe)',
        ...escapeCurlConfigValueLines(
          'apimes_studio_curl_tok',
          '"$APIMES_STUDIO_AGENT_HOOK_TOKEN"',
          '      '
        ),
        ...escapeCurlConfigValueLines(
          'apimes_studio_curl_launch',
          '"${APIMES_STUDIO_AGENT_LAUNCH_TOKEN:-}"',
          '      '
        ),
        '      umask 077',
        '      apimes_studio_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.apimes-studio-hook-curl.XXXXXX" 2>/dev/null) &&',
        `      printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$apimes_studio_curl_tok" "$apimes_studio_curl_launch" > "$apimes_studio_win_tmp_cfg" 2>/dev/null &&`,
        '      apimes_studio_win_tmp_path=$(wslpath -w "$apimes_studio_win_tmp_cfg" 2>/dev/null) &&',
        ...formInvoke(['-K "$apimes_studio_win_tmp_path"'], '      '),
        '      apimes_studio_win_rc=$?',
        '      [ -z "$apimes_studio_win_tmp_cfg" ] || rm -f "$apimes_studio_win_tmp_cfg" 2>/dev/null || :',
        '      (exit "$apimes_studio_win_rc")',
        '      ;;',
        '    (*)'
      ]
    : []

  const formPosixIndent = options.windowsCurlFallback ? '      ' : '  '
  const formPosixBody = [
    resolveCurlFdLine(formPosixIndent),
    ...escapeCurlConfigValueLines(
      'apimes_studio_curl_tok',
      '"$APIMES_STUDIO_AGENT_HOOK_TOKEN"',
      formPosixIndent
    ),
    ...escapeCurlConfigValueLines(
      'apimes_studio_curl_launch',
      '"${APIMES_STUDIO_AGENT_LAUNCH_TOKEN:-}"',
      formPosixIndent
    ),
    ...formInvoke(
      ['-K "$apimes_studio_curl_fd"'],
      formPosixIndent,
      `printf 'header = "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$apimes_studio_curl_tok" "$apimes_studio_curl_launch" | { `,
      '; } 3<&0'
    )
  ]

  return [
    `if [ "\${APIMES_STUDIO_AGENT_HOOK_TRANSPORT:-}" = "${APIMES_STUDIO_HOOK_RAW_JSON_TRANSPORT}" ] && command -v base64 >/dev/null 2>&1 && command -v tr >/dev/null 2>&1; then`,
    ...packMetadata,
    ...(options.cachedMetadata || options.windowsCurlFallback
      ? resolveEndpointCurlConfigLines('    ')
      : []),
    ...rawJsonWindowsBranch,
    ...rawJsonPosixBody,
    ...(options.windowsCurlFallback ? ['        ;;', '    esac'] : []),
    '  }',
    'else',
    ...formWindowsBranch,
    ...formPosixBody,
    ...(options.windowsCurlFallback ? ['      ;;', '  esac'] : []),
    'fi'
  ]
}
