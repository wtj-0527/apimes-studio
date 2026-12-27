import {
  WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
  buildPosixClaudeBackgroundJobGuardLines
} from '../../agent-hooks/installation/scripts/claude-background-job-guard'
import { buildPosixFormHookPostCommand } from '../../agent-hooks/installation/scripts/hook-post-command'
import {
  buildPosixPaneEarlyExitCommand,
  buildWindowsCmdPaneEarlyExitLine,
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  WINDOWS_HOOK_STDIN_READER
} from '../../agent-hooks/installation/scripts/hook-stdin-contract'
import {
  CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS,
  CLAUDE_STATUSLINE_PATHNAME
} from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { wrapWindowsDirectCmdHookCommand } from '../../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import {
  WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME,
  WINDOWS_NATIVE_HOOK_HANDLED_EXIT_CODE
} from '../../agent-hooks/installation/commands/windows-native-hook-executable'
import { getManagedCommand } from './hook-settings'
import { orcaHeaderName } from '../../../shared/branding/apimes-machine-names'
import { isWindowsClaudeHookHelperBlocked } from './windows-hook-helper-state'

const STATUSLINE_CLEANUP_LABEL = 'apimes_studio_statusline_cleanup'
const STATUSLINE_CAPTURE_LABEL = 'orca_statusline_capture'
const STATUSLINE_PROBE_LABEL = 'apimes_studio_statusline_probe'

// Only the handled code proves the helper read stdin; an older copy (0) or a failed start falls
// back to more.com, and a crash (negative NTSTATUS) may have consumed stdin, so it skips the tick.
function buildWindowsNativeCaptureLines(): string[] {
  if (isWindowsClaudeHookHelperBlocked()) {
    return []
  }
  const helper = `"%~dp0${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME}"`
  return [
    `if exist ${helper} (`,
    `  ${helper} claude-statusline "%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul`,
    `  if errorlevel ${WINDOWS_NATIVE_HOOK_HANDLED_EXIT_CODE} if not errorlevel ${WINDOWS_NATIVE_HOOK_HANDLED_EXIT_CODE + 1} goto :${STATUSLINE_PROBE_LABEL}`,
    `  if not errorlevel 0 goto :${STATUSLINE_CLEANUP_LABEL}`,
    ')'
  ]
}

// PowerShell needs a bare safe path; unsafe paths keep runtime HOME to avoid per-tick PowerShell spawns.
export function getManagedStatusLineCommand(scriptPath: string): string {
  return (
    (process.platform === 'win32' ? wrapWindowsDirectCmdHookCommand(scriptPath) : null) ??
    getManagedCommand(scriptPath)
  )
}

// Forward live usage without OAuth polling; emit no stdout to preserve the terminal statusline.
export function getManagedStatusLineScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      // Endpoint refresh never sets the pane key, so this guard precedes background checks and stdin capture.
      buildWindowsCmdPaneEarlyExitLine(),
      WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
      // UUID suffixes and sanitized legacy delimiters keep filenames safe.
      'set "APIMES_STUDIO_STATUSLINE_PANE_ID=%APIMES_STUDIO_PANE_KEY:~-36%"',
      'set "APIMES_STUDIO_STATUSLINE_PANE_ID=%APIMES_STUDIO_STATUSLINE_PANE_ID::=_%"',
      // Buffer before spawning curl; per-pane names avoid same-second %RANDOM% collisions.
      'set "APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE=%TEMP%\\orca-claude-statusline-%APIMES_STUDIO_STATUSLINE_PANE_ID%.tmp"',
      // Throttle before reading stdin: a throttled tick must spawn nothing and leave a concurrent tick's payload alone.
      'set "APIMES_STUDIO_STATUSLINE_STAMP_FILE=%TEMP%\\orca-claude-statusline-last-%APIMES_STUDIO_STATUSLINE_PANE_ID%.tmp"',
      'set "APIMES_STUDIO_STATUSLINE_NOW="',
      'set "APIMES_STUDIO_STATUSLINE_TIME=%TIME: =0%"',
      'for /f "tokens=1-3 delims=:.," %%a in ("%APIMES_STUDIO_STATUSLINE_TIME%") do set /a "APIMES_STUDIO_STATUSLINE_NOW=(1%%a %% 100)*3600+(1%%b %% 100)*60+(1%%c %% 100)" 2>nul',
      'set "APIMES_STUDIO_STATUSLINE_LAST="',
      'set "APIMES_STUDIO_STATUSLINE_ELAPSED="',
      'if exist "%APIMES_STUDIO_STATUSLINE_STAMP_FILE%" set /p APIMES_STUDIO_STATUSLINE_LAST=<"%APIMES_STUDIO_STATUSLINE_STAMP_FILE%"',
      'if defined APIMES_STUDIO_STATUSLINE_LAST for /f "delims=0123456789" %%d in ("%APIMES_STUDIO_STATUSLINE_LAST%") do set "APIMES_STUDIO_STATUSLINE_LAST="',
      'if defined APIMES_STUDIO_STATUSLINE_NOW if defined APIMES_STUDIO_STATUSLINE_LAST set /a "APIMES_STUDIO_STATUSLINE_ELAPSED=APIMES_STUDIO_STATUSLINE_NOW-APIMES_STUDIO_STATUSLINE_LAST" 2>nul',
      `if not defined APIMES_STUDIO_STATUSLINE_ELAPSED goto :${STATUSLINE_CAPTURE_LABEL}`,
      `if %APIMES_STUDIO_STATUSLINE_ELAPSED% GEQ 0 if %APIMES_STUDIO_STATUSLINE_ELAPSED% LSS ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} exit /b 0`,
      `:${STATUSLINE_CAPTURE_LABEL}`,
      // An interrupted tick's payload must not be posted when this read captures nothing.
      'del "%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      ...buildWindowsNativeCaptureLines(),
      `${WINDOWS_HOOK_STDIN_READER} >"%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%" 2>nul`,
      `:${STATUSLINE_PROBE_LABEL}`,
      // Non-subscriber payloads lack rate_limits; skip their endpoint lookup and curl spawn.
      // Escaped quotes match the JSON key, avoiding false matches in paths.
      '"%SystemRoot%\\System32\\findstr.exe" /c:\\"rate_limits\\" "%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      `if errorlevel 1 goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Refresh stale endpoint coordinates after Orca restarts, falling back to PTY env.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      `if "%APIMES_STUDIO_AGENT_HOOK_PORT%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      `if "%APIMES_STUDIO_AGENT_HOOK_TOKEN%"=="" goto :${STATUSLINE_CLEANUP_LABEL}`,
      // Stamp only eligible posts so skipped ticks never postpone the next post.
      'if defined APIMES_STUDIO_STATUSLINE_NOW (>"%APIMES_STUDIO_STATUSLINE_STAMP_FILE%" echo %APIMES_STUDIO_STATUSLINE_NOW%)',
      // An always-defined field posts empty configDir when unset, rather than a literal %VAR%.
      'set "APIMES_STUDIO_STATUSLINE_CONFIG_DIR_FIELD=configDir="',
      'if defined CLAUDE_CONFIG_DIR set "APIMES_STUDIO_STATUSLINE_CONFIG_DIR_FIELD=configDir=%CLAUDE_CONFIG_DIR%"',
      'set "APIMES_STUDIO_HOOK_CURL_CFG="',
      'if defined APIMES_STUDIO_AGENT_HOOK_CURL_CONFIG if exist "%APIMES_STUDIO_AGENT_HOOK_CURL_CONFIG%" set "APIMES_STUDIO_HOOK_CURL_CFG=%APIMES_STUDIO_AGENT_HOOK_CURL_CONFIG%"',
      'if defined APIMES_STUDIO_HOOK_CURL_CFG (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%APIMES_STUDIO_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        '-K "%APIMES_STUDIO_HOOK_CURL_CFG%"',
        '--data-urlencode "paneKey=%APIMES_STUDIO_PANE_KEY%"',
        '--data-urlencode "%APIMES_STUDIO_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%APIMES_STUDIO_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%APIMES_STUDIO_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ') else (',
      [
        '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
        `"http://127.0.0.1:%APIMES_STUDIO_AGENT_HOOK_PORT%${CLAUDE_STATUSLINE_PATHNAME}"`,
        '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
        '-H "Content-Type: application/x-www-form-urlencoded"',
        `-H "${orcaHeaderName('X-Orca-Agent-Hook-Token')}: %APIMES_STUDIO_AGENT_HOOK_TOKEN%"`,
        '--data-urlencode "paneKey=%APIMES_STUDIO_PANE_KEY%"',
        '--data-urlencode "%APIMES_STUDIO_STATUSLINE_CONFIG_DIR_FIELD%"',
        '--data-urlencode "env=%APIMES_STUDIO_AGENT_HOOK_ENV%"',
        '--data-urlencode "version=%APIMES_STUDIO_AGENT_HOOK_VERSION%"',
        '--data-urlencode "payload@%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%"',
        '>nul 2>&1'
      ].join(' '),
      ')',
      `:${STATUSLINE_CLEANUP_LABEL}`,
      'del "%APIMES_STUDIO_STATUSLINE_PAYLOAD_FILE%" >nul 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    buildPosixPaneEarlyExitCommand(),
    // Builtin capture avoids per-tick cat spawns.
    'payload=',
    'while IFS= read -r apimes_studio_statusline_line || [ -n "$apimes_studio_statusline_line" ]; do',
    '  payload="${payload}${apimes_studio_statusline_line}\n"',
    'done',
    'payload=${payload%?}',
    'if [ -z "$payload" ]; then',
    '  exit 0',
    'fi',
    ...buildPosixClaudeBackgroundJobGuardLines(),
    // Non-subscriber payloads lack rate_limits; avoid spawning curl for them.
    'case "$payload" in',
    '  *\'"rate_limits"\'*) ;;',
    '  *) exit 0 ;;',
    'esac',
    'if [ -n "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ] && [ -r "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$APIMES_STUDIO_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$APIMES_STUDIO_AGENT_HOOK_PORT" ] || [ -z "$APIMES_STUDIO_AGENT_HOOK_TOKEN" ] || [ -z "$APIMES_STUDIO_PANE_KEY" ]; then',
    '  exit 0',
    'fi',
    // The stable leaf UUID excludes path-unsafe and overlong tab IDs.
    'apimes_studio_statusline_pane_id=${APIMES_STUDIO_PANE_KEY##*:}',
    // Legacy numeric leaf IDs were tab-local; include a safe tab ID to isolate their stamps.
    'case "$apimes_studio_statusline_pane_id" in',
    "  ''|*[!0-9]*) ;;",
    '  *)',
    '    apimes_studio_statusline_tab_id=${APIMES_STUDIO_PANE_KEY%:*}',
    '    case "$apimes_studio_statusline_tab_id" in',
    "      ''|*[!A-Za-z0-9._-]*) ;;",
    '      *) apimes_studio_statusline_pane_id="${apimes_studio_statusline_tab_id}_${apimes_studio_statusline_pane_id}" ;;',
    '    esac',
    '    ;;',
    'esac',
    'apimes_studio_statusline_stamp="${TMPDIR:-/tmp}/orca-claude-statusline-last-${apimes_studio_statusline_pane_id}"',
    // Use the payload clock to avoid per-tick date spawns; fall back if the schema changes.
    'apimes_studio_statusline_now=',
    'case "$payload" in',
    '  *\'"total_duration_ms"\'*)',
    '    apimes_studio_statusline_duration=${payload#*\'"total_duration_ms"\'}',
    '    apimes_studio_statusline_duration=${apimes_studio_statusline_duration#*:}',
    '    apimes_studio_statusline_duration=${apimes_studio_statusline_duration#"${apimes_studio_statusline_duration%%[![:space:]]*}"}',
    '    apimes_studio_statusline_duration=${apimes_studio_statusline_duration%%[!0-9]*}',
    '    case "$apimes_studio_statusline_duration" in',
    '      0|[1-9]|[1-9][0-9]*)',
    '        if [ "${#apimes_studio_statusline_duration}" -le 15 ]; then',
    '          apimes_studio_statusline_now=$((apimes_studio_statusline_duration / 1000))',
    '        fi',
    '        ;;',
    '    esac',
    '    ;;',
    'esac',
    'if [ -z "$apimes_studio_statusline_now" ]; then',
    '  apimes_studio_statusline_now=$(date +%s 2>/dev/null) || apimes_studio_statusline_now=',
    'fi',
    // Canonical decimals avoid fatal dash octal errors (008); malformed stamps must fail open.
    'case "$apimes_studio_statusline_now" in 0|[1-9]|[1-9][0-9]*) ;; *) apimes_studio_statusline_now= ;; esac',
    'if [ -n "$apimes_studio_statusline_now" ] && [ -f "$apimes_studio_statusline_stamp" ]; then',
    '  apimes_studio_statusline_last=',
    '  IFS= read -r apimes_studio_statusline_last <"$apimes_studio_statusline_stamp" 2>/dev/null || :',
    '  case "$apimes_studio_statusline_last" in 0|[1-9]|[1-9][0-9]*) ;; *) apimes_studio_statusline_last= ;; esac',
    '  if [ "${#apimes_studio_statusline_last}" -gt 15 ]; then apimes_studio_statusline_last=; fi',
    '  if [ -n "$apimes_studio_statusline_last" ]; then',
    '    apimes_studio_statusline_elapsed=$((apimes_studio_statusline_now - apimes_studio_statusline_last))',
    `    if [ "$apimes_studio_statusline_elapsed" -ge 0 ] && [ "$apimes_studio_statusline_elapsed" -lt ${CLAUDE_STATUSLINE_MIN_POST_INTERVAL_SECONDS} ]; then`,
    '      exit 0',
    '    fi',
    '  fi',
    'fi',
    'if [ -n "$apimes_studio_statusline_now" ]; then',
    '  printf \'%s\' "$apimes_studio_statusline_now" >"$apimes_studio_statusline_stamp" 2>/dev/null || :',
    'fi',
    ...buildPosixFormHookPostCommand({
      pathname: CLAUDE_STATUSLINE_PATHNAME,
      dataUrlencodeFields: [
        'paneKey=${APIMES_STUDIO_PANE_KEY}',
        'configDir=${CLAUDE_CONFIG_DIR}',
        'env=${APIMES_STUDIO_AGENT_HOOK_ENV}',
        'version=${APIMES_STUDIO_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || true'
    }),
    'exit 0',
    ''
  ].join('\n')
}
