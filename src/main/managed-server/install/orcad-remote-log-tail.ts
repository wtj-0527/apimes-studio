// Decorate logged errors with a bounded redacted host tail, never telemetry; missing host evidence preserves the original failure.
import { redactString } from '../../../shared/observability/redactor'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { APIMES_DAEMON_LOG_FILENAME } from './orcad-remote-host-support'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  orcadWindowsSlotOpCommand,
  readOrcadWindowsEncodedAnswer
} from './orcad-remote-windows-node'
import { APIMES_DAEMON_WINDOWS_LOG_TAIL_MARKER } from '../host-state/orcad-windows-host-script'
import type { OrcadRemoteExecTarget } from './orcad-remote-runtime-control'

export const APIMES_DAEMON_LOG_TAIL_LINES = 40
export const APIMES_DAEMON_LOG_TAIL_MAX_BYTES = 8 * 1024
// Error decoration must not add an unbounded delay.
const APIMES_DAEMON_LOG_TAIL_TIMEOUT_MS = 10_000

export function orcadLogTailCommand(host: RemoteHostPlatform, slotDir: string): string {
  const log = joinRemotePath(host, slotDir, APIMES_DAEMON_LOG_FILENAME)
  if (isWindowsRemoteHost(host)) {
    return orcadWindowsSlotOpCommand(host, slotDir, 'log-tail', [
      log,
      String(APIMES_DAEMON_LOG_TAIL_MAX_BYTES)
    ])
  }
  return `tail -c ${APIMES_DAEMON_LOG_TAIL_MAX_BYTES} ${quotePosixShell(log)} 2>/dev/null || true`
}

export function parseOrcadLogTail(host: RemoteHostPlatform, output: string): string | null {
  const raw = isWindowsRemoteHost(host)
    ? (readOrcadWindowsEncodedAnswer(output, APIMES_DAEMON_WINDOWS_LOG_TAIL_MARKER) ?? '')
    : output
  const bounded = Buffer.from(raw, 'utf8')
    .subarray(-APIMES_DAEMON_LOG_TAIL_MAX_BYTES)
    .toString('utf8')
  const lines = bounded.replace(/\s+$/u, '').split(/\r?\n/u).slice(-APIMES_DAEMON_LOG_TAIL_LINES)
  const tail = redactString(lines.join('\n'))
  return tail.trim() ? tail : null
}

async function readOrcadLogTail(
  target: OrcadRemoteExecTarget,
  slotDir: string
): Promise<string | null> {
  try {
    // Observe cancellation failures without reusing the already-aborted request signal.
    const output = await execCommand(target.conn, orcadLogTailCommand(target.host, slotDir), {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: APIMES_DAEMON_LOG_TAIL_TIMEOUT_MS
    })
    return parseOrcadLogTail(target.host, output)
  } catch (error) {
    console.warn('[ssh] Could not read the apimes-studiod.log tail:', error)
    return null
  }
}

export async function withOrcadLogTail(
  target: OrcadRemoteExecTarget,
  slotDir: string,
  message: string
): Promise<string> {
  const tail = await readOrcadLogTail(target, slotDir)
  return tail ? `${message}\nLast lines of apimes-studiod.log:\n${tail}` : message
}
