import { homedir } from 'node:os'
import { join } from 'node:path'
import { orcaHomeDirName } from '../../../../shared/branding/apimes-machine-names'

export const MANAGED_HOOK_SCRIPTS_DIR_NAME = 'agent-hooks'

// Parallel Orca instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(homedir(), orcaHomeDirName(), MANAGED_HOOK_SCRIPTS_DIR_NAME, scriptFileName)
}
