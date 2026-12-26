import type { ProcessIdentity } from './daemon-process-identity-query'
import { queryWindowsProcess } from './daemon-process-inspection'
import {
  isStartupDiagnosticsEnabled,
  logStartupDiagnostic
} from '../../../startup/diagnostics/startup-diagnostics'
export async function queryWindowsProcessIdentity(pid: number): Promise<ProcessIdentity | null> {
  const startedAt = performance.now()
  try {
    const evidence = await queryWindowsProcess(pid)
    // A signal-live PID with an absent or denied table row has unknown identity.
    return evidence.status === 'present' && evidence.commandLine
      ? { commandLine: evidence.commandLine, startedAtMs: evidence.startedAtMs }
      : null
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
