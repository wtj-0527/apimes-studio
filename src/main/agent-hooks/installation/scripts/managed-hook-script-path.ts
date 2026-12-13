import { homedir } from 'node:os'
import { join } from 'node:path'
import { orcaHomeDirName } from '../../../../shared/branding/apimes-machine-names'

// Parallel Orca instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(homedir(), orcaHomeDirName(), 'agent-hooks', scriptFileName)
}
