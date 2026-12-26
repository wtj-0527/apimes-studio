import type { ProcessIdentity } from './daemon-process-identity-query'
import { queryWindowsProcess } from './daemon-process-inspection'
export async function queryWindowsProcessIdentity(pid: number): Promise<ProcessIdentity | null> {
  const evidence = await queryWindowsProcess(pid)
  // A signal-live PID with an absent or denied table row has unknown identity.
  return evidence.status === 'present' && evidence.commandLine
    ? { commandLine: evidence.commandLine, startedAtMs: evidence.startedAtMs }
    : null
}
