// COMPAT(wsl-bridge): removed when WSL runs as an orcad host.
import {
  buildAgentFeatureSkillInstallCommand as buildPinnedSkillInstallCommand,
  isSkillSourceCommit
} from '../../../../../shared/skills/installation/agent-feature-install-commands'
import {
  APIMES_STUDIO_CLI_SKILL_NAME,
  APIMES_STUDIO_LINEAR_SKILL_NAME,
  ORCHESTRATION_SKILL_NAME
} from './agent-feature-skill-names'

/** The interactive install, pinned to this build; also the update, since `add` re-copies. */
export function buildAgentFeatureSkillInstallCommand(skillNames: readonly string[]): string {
  if (
    typeof APIMES_STUDIO_BUILD_COMMIT === 'undefined' ||
    !isSkillSourceCommit(APIMES_STUDIO_BUILD_COMMIT)
  ) {
    return ''
  }
  return buildPinnedSkillInstallCommand(skillNames, { sourceCommit: APIMES_STUDIO_BUILD_COMMIT })
}

export const ORCHESTRATION_SKILL_INSTALL_COMMAND = buildAgentFeatureSkillInstallCommand([
  ORCHESTRATION_SKILL_NAME
])

export const APIMES_STUDIO_CLI_ORCHESTRATION_SKILL_INSTALL_COMMAND =
  buildAgentFeatureSkillInstallCommand([APIMES_STUDIO_CLI_SKILL_NAME, ORCHESTRATION_SKILL_NAME])

export const APIMES_STUDIO_LINEAR_SKILL_INSTALL_COMMAND = buildAgentFeatureSkillInstallCommand([
  APIMES_STUDIO_LINEAR_SKILL_NAME
])
