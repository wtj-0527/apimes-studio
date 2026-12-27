import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { APIMES_STUDIO_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsCmdPaneEarlyExitLine
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      buildWindowsCmdPaneEarlyExitLine(),
      `if "%${APIMES_STUDIO_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before Orca restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%APIMES_STUDIO_AGENT_HOOK_TOKEN%"=="" if not "%APIMES_STUDIO_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      buildWindowsAgentHookPostCommand('command-code', { skipEndpointLoad: true }),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "APIMES_STUDIO_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\orca-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined APIMES_STUDIO_AGENT_HOOK_TOKEN if exist "%APPDATA%\\orca-dev-wt" for /d %%D in ("%APPDATA%\\orca-dev-wt\\*") do (',
      '  set "APIMES_STUDIO_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "APIMES_STUDIO_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\orca\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined APIMES_STUDIO_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%APIMES_STUDIO_COMMAND_CODE_ENDPOINT_DIR%" for /r "%APIMES_STUDIO_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "APIMES_STUDIO_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined APIMES_STUDIO_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%APIMES_STUDIO_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set APIMES_STUDIO_AGENT_HOOK_PORT" if "%%L"=="%APIMES_STUDIO_AGENT_HOOK_PORT%" call "%%APIMES_STUDIO_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${APIMES_STUDIO_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__apimes_studio_read_ancestor_var() {',
    '  __apimes_studio_name="$1"',
    '  __apimes_studio_pid="${PPID:-}"',
    '  while [ -n "$__apimes_studio_pid" ] && [ "$__apimes_studio_pid" != "0" ] && [ "$__apimes_studio_pid" != "1" ]; do',
    '    __apimes_studio_env=""',
    '    if [ -r "/proc/$__apimes_studio_pid/environ" ]; then',
    '      __apimes_studio_env=$(tr "\\000" "\\n" < "/proc/$__apimes_studio_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__apimes_studio_env" ]; then',
    '      __apimes_studio_env=$(ps eww -p "$__apimes_studio_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__apimes_studio_env" | grep -qx '${APIMES_STUDIO_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __apimes_studio_value=$(printf "%s\\n" "$__apimes_studio_env" | sed -n "s/^${__apimes_studio_name}=//p" | head -n 1)',
    '    if [ -n "$__apimes_studio_value" ]; then',
    '      printf "%s\\n" "$__apimes_studio_value"',
    '      return 0',
    '    fi',
    '    __apimes_studio_pid=$(ps -o ppid= -p "$__apimes_studio_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__apimes_studio_fill_token_from_ancestor() {',
    '  __apimes_studio_value=$(__apimes_studio_read_ancestor_var APIMES_STUDIO_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__apimes_studio_value" ] && export "APIMES_STUDIO_AGENT_HOOK_TOKEN=$__apimes_studio_value"',
    '}',
    '__apimes_studio_endpoint_value() {',
    '  __apimes_studio_endpoint_name="$1"',
    '  __apimes_studio_endpoint_path="$2"',
    '  sed -n "s/^${__apimes_studio_endpoint_name}=//p" "$__apimes_studio_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__apimes_studio_fill_from_endpoint_file() {',
    '  __apimes_studio_endpoint_path="$1"',
    '  [ -r "$__apimes_studio_endpoint_path" ] || return 0',
    '  __apimes_studio_endpoint_port=$(__apimes_studio_endpoint_value APIMES_STUDIO_AGENT_HOOK_PORT "$__apimes_studio_endpoint_path")',
    '  if [ -n "${APIMES_STUDIO_AGENT_HOOK_PORT:-}" ] && [ -n "$__apimes_studio_endpoint_port" ] && [ "$__apimes_studio_endpoint_port" != "$APIMES_STUDIO_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__apimes_studio_endpoint_path" = "${APIMES_STUDIO_AGENT_HOOK_ENDPOINT:-}" ]; then APIMES_STUDIO_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __apimes_studio_endpoint_name in APIMES_STUDIO_AGENT_HOOK_PORT APIMES_STUDIO_AGENT_HOOK_TOKEN APIMES_STUDIO_AGENT_HOOK_ENV APIMES_STUDIO_AGENT_HOOK_VERSION; do',
    '    eval "__apimes_studio_current=\\${$__apimes_studio_endpoint_name:-}"',
    '    [ -z "$__apimes_studio_current" ] || continue',
    '    __apimes_studio_endpoint_value=$(__apimes_studio_endpoint_value "$__apimes_studio_endpoint_name" "$__apimes_studio_endpoint_path")',
    '    [ -n "$__apimes_studio_endpoint_value" ] && export "$__apimes_studio_endpoint_name=$__apimes_studio_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ] && [ -r "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ]; then',
    '  __apimes_studio_fill_from_endpoint_file "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$APIMES_STUDIO_AGENT_HOOK_TOKEN" ] && [ -n "$APIMES_STUDIO_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/orca-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/orca-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/orca-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/orca-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/orca-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/orca-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/orca/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/orca/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^APIMES_STUDIO_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$APIMES_STUDIO_AGENT_HOOK_PORT" ]; then',
    '      __apimes_studio_fill_from_endpoint_file "$endpoint"',
    '      APIMES_STUDIO_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$APIMES_STUDIO_AGENT_HOOK_TOKEN" ] && [ -n "$APIMES_STUDIO_PANE_KEY" ] && [ -n "$APIMES_STUDIO_AGENT_HOOK_PORT" ]; then',
    '  APIMES_STUDIO_AGENT_HOOK_ENDPOINT=',
    '  __apimes_studio_fill_token_from_ancestor',
    'fi',
    'if [ -z "$APIMES_STUDIO_AGENT_HOOK_PORT" ] || [ -z "$APIMES_STUDIO_AGENT_HOOK_TOKEN" ] || [ -z "$APIMES_STUDIO_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${APIMES_STUDIO_PANE_KEY}',
        'tabId=${APIMES_STUDIO_TAB_ID}',
        'worktreeId=${APIMES_STUDIO_WORKTREE_ID}',
        'env=${APIMES_STUDIO_AGENT_HOOK_ENV}',
        'version=${APIMES_STUDIO_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
