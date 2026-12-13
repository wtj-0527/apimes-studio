// Fork rename (12-12): the daemon's slots and host files moved from `orcad*` to `apimes-studiod*`.
// A daemon started by an older build only watches its old stop-request name, so it is stopped by PID.
// apimes-rename: keep legacy orcad names
import type { RemoteInstallTransport } from './remote-install-transport'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { remoteInstallListingRegexSourceForPrefix } from './remote-install-model'
import { execHostCommand } from '../../ssh/remote-exec/remote-host-exec'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { powerShellCommand } from '../../ssh/remote-exec/ssh-remote-powershell'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { quotePowerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'

const LEGACY_SLOT_PREFIX = 'orcad'
const LEGACY_POSIX_PID_FILE = '.orcad-pid'
const LEGACY_WINDOWS_PROCESS_FILE = '.orcad-process.json'
/** Root bookkeeping of the old names. The old secret store lives with the profile data and is left alone. */
export const LEGACY_ORCAD_ROOT_ENTRIES = [
  'orcad-active.json',
  'orcad-held-fence-tokens.json',
  'orcad-idle-stop.json',
  'orcad-machine.json',
  'orcad-machine.arbiter',
  'orcad-pending-activation.json',
  'orcad-update-notice.json',
  'orcad-state-mutation.lock',
  'orcad-state-snapshots',
  'orcad-stop-receipts',
  '.orcad-activation-transaction',
  '.orcad-state-restore-stage',
  '.orcad-launch-ssh-session'
] as const
export const LEGACY_ORCAD_CLEANED_MARKER = 'LEGACY_ORCAD_CLEANED'

function legacySlotRegex(): string {
  return remoteInstallListingRegexSourceForPrefix(LEGACY_SLOT_PREFIX)
}

/** Stops a daemon only when its argv names that slot, so a recycled PID is left alone. */
export function legacyOrcadCleanupPosixCommand(root: string): string {
  const entries = LEGACY_ORCAD_ROOT_ENTRIES.map(quotePosixShell).join(' ')
  return [
    `cd ${quotePosixShell(root)} 2>/dev/null || { echo ${LEGACY_ORCAD_CLEANED_MARKER}; exit 0; };`,
    `slots=$(ls -A | grep -E ${quotePosixShell(legacySlotRegex())});`,
    'pids=;',
    'for s in $slots; do',
    `  pid=$(cat "$s/${LEGACY_POSIX_PID_FILE}" 2>/dev/null);`,
    '  case "$pid" in ""|*[!0-9]*) continue;; esac;',
    '  args=$(ps -p "$pid" -o args= 2>/dev/null) || continue;',
    '  case "$args" in *"/$s/"*) kill -TERM "$pid" 2>/dev/null && pids="$pids $pid";; esac;',
    'done;',
    'i=0;',
    'while [ -n "$pids" ] && [ "$i" -lt 50 ]; do',
    '  alive=; for p in $pids; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done;',
    '  pids=$alive; [ -n "$pids" ] && sleep 0.1; i=$((i+1));',
    'done;',
    'for p in $pids; do kill -KILL "$p" 2>/dev/null; done;',
    `rm -rf -- $slots ${entries} orcad-host-script-* 2>/dev/null;`,
    `echo ${LEGACY_ORCAD_CLEANED_MARKER}`
  ].join('\n')
}

export function legacyOrcadCleanupWindowsScript(root: string): string {
  const entries = LEGACY_ORCAD_ROOT_ENTRIES.map(quotePowerShellLiteral).join(',')
  return [
    `$base = ${quotePowerShellLiteral(root)}`,
    `if (Test-Path -LiteralPath $base) {`,
    `  $slots = @(Get-ChildItem -LiteralPath $base -Directory -Force | Where-Object { $_.Name -match ${quotePowerShellLiteral(legacySlotRegex())} })`,
    '  foreach ($slot in $slots) {',
    `    try { $id = [int](Get-Content -LiteralPath (Join-Path $slot.FullName ${quotePowerShellLiteral(LEGACY_WINDOWS_PROCESS_FILE)}) -Raw | ConvertFrom-Json).pid } catch { continue }`,
    '    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue',
    '    if ($proc -and $proc.CommandLine -and $proc.CommandLine.Contains($slot.FullName)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }',
    '  }',
    '  Start-Sleep -Milliseconds 500',
    `  $names = @(${entries})`,
    `  Get-ChildItem -LiteralPath $base -Force | Where-Object { $names -contains $_.Name -or $_.Name -like 'orcad-host-script-*' } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue`,
    '  foreach ($slot in $slots) { Remove-Item -LiteralPath $slot.FullName -Recurse -Force -ErrorAction SilentlyContinue }',
    '}',
    `Write-Output ${quotePowerShellLiteral(LEGACY_ORCAD_CLEANED_MARKER)}`
  ].join('\n')
}

/** Best-effort and idempotent: a host without old installs answers at once. */
export async function removeLegacyOrcadInstalls(
  conn: RemoteInstallTransport,
  host: RemoteHostPlatform,
  remoteHome: string,
  signal?: AbortSignal
): Promise<boolean> {
  const root = joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR)
  const command = isWindowsRemoteHost(host)
    ? powerShellCommand(legacyOrcadCleanupWindowsScript(root))
    : legacyOrcadCleanupPosixCommand(root)
  try {
    const output = await execHostCommand(conn, host, command, { signal })
    return output.includes(LEGACY_ORCAD_CLEANED_MARKER)
  } catch (err) {
    if (isUnconfirmedSshCommandTermination(err)) {
      throw err
    }
    return false
  }
}
