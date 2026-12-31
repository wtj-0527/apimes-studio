import { extractExecutableToken } from './daemon-executable-token'
import { legacyMachine } from '../../../../shared/branding/apimes-legacy-machine'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { getDaemonPidPath } from '../../launch/daemon-spawner'
import { parseDaemonPidFile, type ParsedDaemonPid } from './daemon-pid-file-parse'
import { getPsProcessIdentityAsync } from './daemon-process-identity-query'
import { queryWindowsProcessIdentity as inspectWindowsIdentity } from './windows-daemon-process-identity'
import {
  isStartupDiagnosticsEnabled,
  logStartupDiagnostic
} from '../../../diagnostics/startup-diagnostics'

import {
  START_TIME_TOLERANCE_MS,
  getProcessStartedAtMs,
  startTimesWithinTolerance
} from './daemon-process-start-time'
import { readDaemonProcessIncarnation } from './daemon-ready-identity'
import { PROTOCOL_VERSION } from '../../protocol/daemon-protocol-version'

// Windows OS creation precedes Node self-report; allow bootstrap delays from antivirus or disk pressure.
const WIN32_START_TIME_TOLERANCE_MS = 10_000
// macOS ps drops fractions of a second, so a healthy host's own report can trail it by about 2 s.
const PS_START_TIME_TOLERANCE_MS = 3_000

function isRustTerminalHostExecutable(commandLine: string): boolean {
  const executable = extractExecutableToken(commandLine)
  if (!executable) {
    return false
  }
  const normalized = executable.toLowerCase()
  if (normalized.startsWith('\\\\?\\pipe\\') || normalized.startsWith('\\\\.\\pipe\\')) {
    return false
  }
  const basename = normalized.slice(
    Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\')) + 1
  )
  return (
    basename === legacyMachine.terminalCrate ||
    basename === `${legacyMachine.terminalCrate}.exe` ||
    basename === 'apimes-studio-terminal-host' ||
    basename === 'apimes-studio-terminal-host.exe'
  )
}

export function commandLineMatchesDaemon(
  commandLine: string,
  socketPath: string,
  tokenPath: string,
  launchSocketPath?: string | null,
  launchTokenPath?: string | null,
  requiredLaunchNonce?: string,
  expectedLaunchNonce?: string
): boolean {
  const args =
    requiredLaunchNonce !== undefined || expectedLaunchNonce !== undefined
      ? commandLine.split(commandLine.includes('\0') ? '\0' : /\s+/)
      : null
  if (requiredLaunchNonce !== undefined && args) {
    const index = args.indexOf('--launch-nonce')
    if (
      index === -1 ||
      index !== args.lastIndexOf('--launch-nonce') ||
      args[index + 1] !== requiredLaunchNonce
    ) {
      return false
    }
  } else if (expectedLaunchNonce !== undefined && args) {
    const index = args.indexOf('--launch-nonce')
    if (
      index !== -1 &&
      (index !== args.lastIndexOf('--launch-nonce') || args[index + 1] !== expectedLaunchNonce)
    ) {
      return false
    }
  }
  const isDaemonBinary =
    commandLine.includes('daemon-entry') ||
    commandLine.includes('daemon-relay-entry') ||
    isRustTerminalHostExecutable(commandLine)
  if (!isDaemonBinary) {
    return false
  }
  const matchesCanonical = commandLine.includes(socketPath) && commandLine.includes(tokenPath)
  const matchesLaunch =
    typeof launchSocketPath === 'string' &&
    launchSocketPath.length > 0 &&
    typeof launchTokenPath === 'string' &&
    launchTokenPath.length > 0 &&
    commandLine.includes(launchSocketPath) &&
    commandLine.includes(launchTokenPath)
  return matchesCanonical || matchesLaunch
}

export function isNoSuchProcessError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH'
}

/** Inspection failures are unknown, never proof that a live daemon lost ownership. */
export type DaemonProcessIdentity = 'match' | 'mismatch' | 'unknown'

type RecordedDaemonStart = Pick<ParsedDaemonPid, 'startedAtMs'> &
  Partial<Pick<ParsedDaemonPid, 'linuxStartTicks' | 'bootId'>>

/** Linux start ticks and boot_id survive the btime drift that skews wall-clock start times. */
async function matchRecordedLinuxIncarnation(
  pid: number,
  recorded: RecordedDaemonStart
): Promise<DaemonProcessIdentity | null> {
  // Single-field records fall back to btime; daemon-incarnation-evidence treats them as unknown.
  if (!recorded.linuxStartTicks || !recorded.bootId) {
    return null
  }
  const actual = await readDaemonProcessIncarnation(pid)
  if (!actual) {
    return null
  }
  return actual.linuxStartTicks === recorded.linuxStartTicks && actual.bootId === recorded.bootId
    ? 'match'
    : 'mismatch'
}

type ExpectedDaemonProcess = {
  socketPath: string
  tokenPath: string
  recorded: RecordedDaemonStart
  launchSocketPath?: string | null
  launchTokenPath?: string | null
  requiredLaunchNonce?: string
  expectedLaunchNonce?: string
  /** How far the report may trail `ps`. Only for callers that never signal the pid, or that require its nonce. */
  psToleranceMs?: number
}

export async function inspectDaemonProcessIdentity(
  pid: number,
  expected: ExpectedDaemonProcess
): Promise<DaemonProcessIdentity> {
  const { recorded, requiredLaunchNonce } = expected
  // A required nonce in argv already names the daemon, so stopping accepts what offering a restart does.
  const psToleranceMs =
    expected.psToleranceMs ??
    (requiredLaunchNonce === undefined ? START_TIME_TOLERANCE_MS : PS_START_TIME_TOLERANCE_MS)
  const probeSignalZero = (): 'alive' | 'exited' | 'denied' => {
    try {
      process.kill(pid, 0)
      return 'alive'
    } catch (error) {
      return isNoSuchProcessError(error) ? 'exited' : 'denied'
    }
  }
  const initialLiveness = probeSignalZero()
  if (initialLiveness !== 'alive') {
    // Only ESRCH proves absence; EPERM must immediately refuse ownership cleanup.
    return initialLiveness === 'exited' ? 'mismatch' : 'unknown'
  }

  const requireStart = requiredLaunchNonce !== undefined
  const matches = (commandLine: string) =>
    commandLineMatchesDaemon(
      commandLine,
      expected.socketPath,
      expected.tokenPath,
      expected.launchSocketPath,
      expected.launchTokenPath,
      requiredLaunchNonce,
      expected.expectedLaunchNonce
    )
  const verdict = async (
    cmdMatches: boolean,
    actualStartedAtMs: number | null,
    toleranceMs: number
  ): Promise<DaemonProcessIdentity> => {
    if (!cmdMatches) {
      return 'mismatch'
    }
    const incarnation = await matchRecordedLinuxIncarnation(pid, recorded)
    if (incarnation) {
      return incarnation
    }
    if (
      startTimesWithinTolerance(actualStartedAtMs, recorded.startedAtMs, toleranceMs, requireStart)
    ) {
      return 'match'
    }
    // Matching live PID and argv with unavailable or skewed start time cannot authorize a kill or prove exit.
    return 'unknown'
  }

  if (process.platform === 'win32') {
    const identity = await queryWindowsProcessIdentity(pid)
    if (identity === null) {
      return probeSignalZero() === 'exited' ? 'mismatch' : 'unknown'
    }
    // Image names alone cannot distinguish a recycled PID from this protocol endpoint.
    return verdict(
      matches(identity.commandLine),
      identity.startedAtMs,
      WIN32_START_TIME_TOLERANCE_MS
    )
  }

  try {
    const cmdline = await readFile(`/proc/${pid}/cmdline`, 'utf8')
    return await verdict(matches(cmdline), getProcessStartedAtMs(pid), START_TIME_TOLERANCE_MS)
  } catch {
    const identity = await getPsProcessIdentityAsync(pid)
    if (!identity) {
      return probeSignalZero() === 'exited' ? 'mismatch' : 'unknown'
    }
    const trailsPs = Number(recorded.startedAtMs) > Number(identity.startedAtMs)
    const toleranceMs = trailsPs ? psToleranceMs : START_TIME_TOLERANCE_MS
    return verdict(matches(identity.commandLine), identity.startedAtMs, toleranceMs)
  }
}

async function getDaemonCommandLine(pid: number): Promise<string | null> {
  if (process.platform === 'win32') {
    return (await queryWindowsProcessIdentity(pid))?.commandLine ?? null
  }

  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8')
  } catch {
    return (await getPsProcessIdentityAsync(pid))?.commandLine ?? null
  }
}

export type DaemonLaunchIdentity = 'match' | 'mismatch' | 'unknown'

export async function getDaemonLaunchIdentity(
  runtimeDir: string,
  socketPath: string,
  tokenPath: string,
  expectedEntryPath: string,
  protocolVersion = PROTOCOL_VERSION
): Promise<DaemonLaunchIdentity> {
  const parsedPid = await readVerifiedDaemonPid(runtimeDir, socketPath, tokenPath, protocolVersion)
  if (!parsedPid) {
    return 'unknown'
  }

  if (parsedPid.entryPath) {
    return parsedPid.entryPath === expectedEntryPath ? 'match' : 'mismatch'
  }

  // Older records lack entryPath; use argv to avoid adopting a daemon from a deleted sibling checkout.
  const commandLine = await getDaemonCommandLine(parsedPid.pid)
  if (!commandLine) {
    return 'unknown'
  }
  return commandLine.includes(expectedEntryPath) ? 'match' : 'mismatch'
}

export async function readVerifiedDaemonPid(
  runtimeDir: string,
  socketPath: string,
  tokenPath: string,
  protocolVersion = PROTOCOL_VERSION
): Promise<ParsedDaemonPid | null> {
  let parsedPid: ParsedDaemonPid | null
  try {
    parsedPid = parseDaemonPidFile(
      await readFile(getDaemonPidPath(runtimeDir, protocolVersion), 'utf8')
    )
  } catch {
    return null
  }

  if (
    !parsedPid ||
    (await inspectDaemonProcessIdentity(parsedPid.pid, {
      socketPath,
      tokenPath,
      recorded: parsedPid,
      launchSocketPath: parsedPid.launchSocketPath,
      launchTokenPath: parsedPid.launchTokenPath,
      psToleranceMs: PS_START_TIME_TOLERANCE_MS
    })) !== 'match'
  ) {
    return null
  }

  return parsedPid
}

async function queryWindowsProcessIdentity(pid: number) {
  const startedAt = performance.now()
  try {
    return await inspectWindowsIdentity(pid)
  } finally {
    if (isStartupDiagnosticsEnabled()) {
      logStartupDiagnostic('daemon-pid-check', {
        t: Math.round(performance.now()),
        pid,
        ms: Math.round(performance.now() - startedAt)
      })
    }
  }
}
