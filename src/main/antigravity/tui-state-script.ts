import { ANTIGRAVITY_TUI_CONVERSATION_EVENT } from '../../shared/agent-hook-listener/providers/antigravity/antigravity-event-rules'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '../../shared/agent-hook-listener/transport/agent-hook-spool'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../agent-hooks/installation/commands/windows-native-hook-executable'
import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { buildHookProcessCapture } from '../agent-hooks/installation/scripts/hook-process-capture'
import {
  buildWindowsHookEnvironmentGuardLines,
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

const ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE = 17

// Report idle TUI conversation switches (/resume, /clear) silently so agy leaves title/statusLine untouched.
export function getAntigravityTuiStateScript(
  target: 'local' | 'posix' = 'local',
  windowsRuntimePath = process.execPath
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      'if "%APIMES_STUDIO_PANE_KEY%"=="" exit /b 0',
      `set "APIMES_STUDIO_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}"`,
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      `if exist "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" (`,
      `  "%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}" antigravity >nul 2>nul`,
      `  if errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE} if not errorlevel ${ANTIGRAVITY_NATIVE_HANDLED_EXIT_CODE + 1} exit /b 0`,
      '  if not errorlevel 0 exit /b 0',
      ')',
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "BUN_BE_BUN=1"',
      'set "BUN_OPTIONS="',
      `if not defined APIMES_STUDIO_AGENT_HOOK_NODE set "APIMES_STUDIO_AGENT_HOOK_NODE=${windowsRuntimePath.replaceAll('%', '%%')}"`,
      'pushd "%~dp0" >nul 2>nul || exit /b 0',
      '"%APIMES_STUDIO_AGENT_HOOK_NODE%" "%~dp0antigravity-hook-post.cjs" >nul 2>nul',
      'popd >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    '[ -n "${APIMES_STUDIO_PANE_KEY:-}" ] || exit 0',
    'payload=',
    'while IFS= read -r apimes_studio_line || [ -n "$apimes_studio_line" ]; do payload="${payload}${apimes_studio_line}"; [ "${#payload}" -le 65536 ] || exit 0; done',
    'case "$payload" in *\'"agent_state":"idle"\'*|*\'"agent_state": "idle"\'*) ;; *) exit 0 ;; esac',
    'apimes_studio_conv_id=',
    'case "$payload" in *\'"conversation_id":"\'*) apimes_studio_conv_id=${payload#*\'"conversation_id":"\'} ; apimes_studio_conv_id=${apimes_studio_conv_id%%\'"\'*} ;; *\'"conversation_id": "\'*) apimes_studio_conv_id=${payload#*\'"conversation_id": "\'} ; apimes_studio_conv_id=${apimes_studio_conv_id%%\'"\'*} ;; esac',
    'case "$apimes_studio_conv_id" in [0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]-[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]) ;; *) exit 0 ;; esac',
    '[ -n "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ] && [ -r "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ] && . "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    '[ -n "$APIMES_STUDIO_AGENT_HOOK_PORT" ] && [ -n "$APIMES_STUDIO_AGENT_HOOK_TOKEN" ] || exit 0',
    'apimes_studio_stamp_file=',
    'apimes_studio_stamp_val="${APIMES_STUDIO_AGENT_HOOK_PORT}:${APIMES_STUDIO_HOOK_AGENT_PID:-}:${apimes_studio_conv_id}"',
    'if [ -r "${APIMES_STUDIO_AGENT_HOOK_ENDPOINT:-}" ]; then',
    '  apimes_studio_stamp_id=$APIMES_STUDIO_PANE_KEY',
    '  while :; do case "$apimes_studio_stamp_id" in *[/:]*) apimes_studio_stamp_id="${apimes_studio_stamp_id%%[/:]*}_${apimes_studio_stamp_id#*[/:]}" ;; *) break ;; esac; done',
    '  case "$apimes_studio_stamp_id" in',
    "    ''|*[!A-Za-z0-9._-]*) ;;",
    '    *)',
    `      apimes_studio_stamp_dir="\${APIMES_STUDIO_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}"`,
    '      apimes_studio_stamp_file="${apimes_studio_stamp_dir}/agy-conv-${apimes_studio_stamp_id}"',
    '      apimes_studio_stamp_prev=',
    '      [ -r "$apimes_studio_stamp_file" ] && IFS= read -r apimes_studio_stamp_prev <"$apimes_studio_stamp_file" 2>/dev/null || :',
    '      [ "$apimes_studio_stamp_prev" = "$apimes_studio_stamp_val" ] && exit 0 ;;',
    '  esac',
    'fi',
    ...buildHookProcessCapture(),
    `APIMES_STUDIO_ANTIGRAVITY_EVENT=${ANTIGRAVITY_TUI_CONVERSATION_EVENT}`,
    'payload="{\\"conversation_id\\":\\"${apimes_studio_conv_id}\\",\\"agent_state\\":\\"idle\\"}"',
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/antigravity',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${APIMES_STUDIO_PANE_KEY}',
        'tabId=${APIMES_STUDIO_TAB_ID}',
        'worktreeId=${APIMES_STUDIO_WORKTREE_ID}',
        'env=${APIMES_STUDIO_AGENT_HOOK_ENV}',
        'version=${APIMES_STUDIO_AGENT_HOOK_VERSION}',
        'hook_event_name=${APIMES_STUDIO_ANTIGRAVITY_EVENT}',
        'agentProcess=${apimes_studio_agent_process}',
        'tmuxPane=${apimes_studio_tmux_pane}'
      ],
      failOnHttpError: true,
      suffix: ' >/dev/null 2>&1'
    }),
    'if [ "$?" -eq 0 ] && [ -n "$apimes_studio_stamp_file" ]; then',
    '  [ -d "$apimes_studio_stamp_dir" ] || mkdir -m 700 "$apimes_studio_stamp_dir" 2>/dev/null || :',
    '  umask 077',
    '  printf \'%s\\n\' "$apimes_studio_stamp_val" >"${apimes_studio_stamp_file}.$$" 2>/dev/null && mv -f "${apimes_studio_stamp_file}.$$" "$apimes_studio_stamp_file" 2>/dev/null || rm -f "${apimes_studio_stamp_file}.$$" 2>/dev/null',
    'fi',
    'exit 0',
    ''
  ].join('\n')
}
