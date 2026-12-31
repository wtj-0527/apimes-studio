import { bootstrapHostProcess } from '../pty/host-env/host-process-bootstrap'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  APIMES_DAEMON_VERSION,
  APIMES_DAEMON_VERSION_FILENAME
} from '../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { resolveOrcadExitCode } from './serve-startup/orcad-exit-code'
import {
  APIMES_DAEMON_PROFILE_PREFLIGHT_FLAG,
  APIMES_DAEMON_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/orcad-distribution/orcad-profile-preflight-flags'
import {
  formatOrcadNativePreflightReport,
  APIMES_DAEMON_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/orcad-distribution/orcad-native-preflight-report'
import {
  APIMES_DAEMON_CANCEL_MANAGED_STOP_FLAG,
  APIMES_DAEMON_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/orcad-lifecycle/orcad-stop-request-flags'
import {
  APIMES_DAEMON_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/orcad-lifecycle/windows-breakaway-launch'
import { parseArgs } from './serve-startup/orcad-command-arguments'
import { APIMES_DAEMON_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/orcad-lifecycle/orcad-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { APIMES_DAEMON_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/orcad-lifecycle/orcad-startup-failure'

function bootstrapOrcadHostProcess(): void {
  // Claim malloc tunables and clear inherited pane/agent identity before any mode can spawn.
  bootstrapHostProcess('apimes-studiod-main')
}

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()
bootstrapOrcadHostProcess()

function failStartup(error: unknown): void {
  console.error(APIMES_DAEMON_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveOrcadExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
// Launchers from 0.0.3 can still preflight the next package.
if (process.argv[2]?.startsWith('--orcad-')) {
  process.argv[2] = process.argv[2].replace(/^--orcad-/, '--apimes-studiod-')
}
if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  const separator = process.argv.indexOf('--orcad-args', 3)
  if (separator >= 3) {
    process.argv[separator] = APIMES_DAEMON_WINDOWS_BREAKAWAY_CONTRACT.argsFlag
  }
}
if (process.argv.includes('--apimes-studiod-smoke-load-check')) {
  // Activation and one-shot modes load lazily; load them here so the guard still covers their graph.
  void Promise.all([loadServeModules(), import('./runtime-launch/windows-breakaway-launcher')])
    .then(() => import('../backend/core-runtime-activation'))
    .then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--apimes-studiod-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/orcad-structured-provider-smoke')
    .then(({ smokeLoadOrcadStructuredProviders }) => smokeLoadOrcadStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  void import('./runtime-launch/windows-breakaway-launcher').then(
    ({ runWindowsBreakawayLaunchIfRequested }) =>
      runWindowsBreakawayLaunchIfRequested(APIMES_DAEMON_WINDOWS_BREAKAWAY_CONTRACT, process.argv),
    failStartup
  )
} else if (
  process.argv[2] === APIMES_DAEMON_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === APIMES_DAEMON_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/orcad-managed-stop-command').then(
    ({ runOrcadManagedStopCommandAndExit }) =>
      runOrcadManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === APIMES_DAEMON_RECLAIM_STALE_LOCK_FLAG) {
  void import('../apimes-studiod/instance-lock/stale-lock-reclaim').then(
    ({ runOrcadStaleLockReclaimCommandAndExit }) =>
      runOrcadStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startOrcadProcess()
}

async function readOrcadCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(
        join(installSiblingDir(dirname(__filename)), APIMES_DAEMON_VERSION_FILENAME),
        'utf8'
      )
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return APIMES_DAEMON_VERSION
}

function loadServeModules() {
  return Promise.all([
    import('./runtime-launch/orcad-bundled-runtime'),
    import('../server/serve-stdout-boundary'),
    import('./runtime-launch/orcad-profile-preflight'),
    import('../providers/pty/node-pty-load-failure'),
    import('../pty/rust-pty-host/rust-pty-binary-path'),
    import('./native-runtime/orcad-native-preflight'),
    import('./serve-startup/orcad-command-startup'),
    import('../memory/idle-malloc-trim'),
    import('../crash-reporting/stdio-write-error-sink')
  ])
}

function startOrcadProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readOrcadCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void import('./serve-startup/orcad-command-startup')
        .then(({ main }) => main(argv))
        .catch(failStartup)
      return
    }
    const flag = process.argv[2]
    if (flag === APIMES_DAEMON_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void Promise.all([
        import('./runtime-launch/orcad-bundled-runtime'),
        import('./native-runtime/orcad-native-preflight')
      ])
        .then(async ([{ assertOrcadServerRuntime }, { evaluateOrcadNativePreflightReport }]) => {
          assertOrcadServerRuntime()
          const { status, reason } = await evaluateOrcadNativePreflightReport()
          const report = formatOrcadNativePreflightReport(status, reason)
          process.stdout.write(`${report}\n`, () => process.exit(0))
        })
        .catch(failStartup)
    } else if (
      (flag === APIMES_DAEMON_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === APIMES_DAEMON_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void Promise.all([
        import('./runtime-launch/orcad-bundled-runtime'),
        import('./runtime-launch/orcad-profile-preflight')
      ])
        .then(async ([{ assertOrcadServerRuntime }, { runOrcadProfilePreflight }]) => {
          assertOrcadServerRuntime()
          await runOrcadProfilePreflight(process.argv[3], {
            nativeFeatures: flag === APIMES_DAEMON_PROFILE_PREFLIGHT_FLAG,
            servedUserDataPath: process.argv[4]
          })
          // The owner reads EOF; lingering native handles must not keep this probe alive.
          process.stdout.write('', () => process.exit(0))
        })
        .catch(failStartup)
    } else {
      void loadServeModules()
        .then(
          async ([
            { assertOrcadServerRuntime },
            { reserveServeStdoutForReadiness },
            {
              confirmBundledOrcadStartupQualified,
              discardBundledOrcadStartupQualification,
              forgetBundledOrcadStartupQualification,
              preflightBundledOrcadStartup
            },
            { onNodePtyLoadFailure },
            { probeRustPtyHostReadiness },
            { runOrcadNativePreflightVerdict },
            { main },
            { startIdleMallocTrim },
            { installStdioWriteErrorSink }
          ]) => {
            // A full log volume must not stop the server; a failed readiness write still does.
            installStdioWriteErrorSink()
            assertOrcadServerRuntime()
            // Stdout is the readiness API; send incidental diagnostics to stderr.
            reserveServeStdoutForReadiness()
            const qualified = await preflightBundledOrcadStartup()
            onNodePtyLoadFailure(() => void discardBundledOrcadStartupQualification())
            // Probe before deferred node-pty loading can crash this process; skip when a slot already
            // qualified on this unchanged host or the Rust orca-terminal-host binary passes its probe.
            const rustPtyHost = qualified ? 'ready' : await probeRustPtyHostReadiness()
            if (
              runOrcadNativePreflightVerdict({
                qualified: rustPtyHost === 'ready',
                rustPtyHost
              }) !== 'ok'
            ) {
              forgetBundledOrcadStartupQualification()
            }
            await main()
            await confirmBundledOrcadStartupQualified()
            startIdleMallocTrim()
          }
        )
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
