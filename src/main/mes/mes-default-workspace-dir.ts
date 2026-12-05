// Mes fork layer (docs/mes/FORK.md): APIMes Studio keeps new workspaces in `~/apimes-studio`
// (mes-machine-names.ts), never in Orca's `~/orca`. A profile still holding Orca's untouched
// default, `~/orca/workspaces`, moves to APIMes Studio's; a folder the user chose stays. The load
// path records the old root in the workspace-folder history, so checkouts already there stay listed.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'
import { getDefaultWorkspaceDir } from '../../shared/orca-profiles/constants'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

export function withMesDefaultWorkspaceDir(
  settings: Partial<GlobalSettings>,
  home = homedir()
): Partial<GlobalSettings> {
  if (!isMesForkActive() || typeof settings.workspaceDir !== 'string') {
    return settings
  }
  const upstreamDefault = join(home, 'orca', 'workspaces')
  return normalizeRuntimePathForComparison(settings.workspaceDir) ===
    normalizeRuntimePathForComparison(upstreamDefault)
    ? { ...settings, workspaceDir: getDefaultWorkspaceDir(home) }
    : settings
}
