// APIMes fork layer: the APIMes routing an install saved before the 12-13 rename named its launch
// variables MES_APIMES_KEY / MES_APIMES_MODEL and Codex's provider `mes_apimes`. Each variable keeps
// its value under the current name and Codex's flags are written again, so a signed-in user stays
// routed; the agents' own config files follow on the next model refresh (apimes-agent-providers.ts).
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { TUI_AGENT_CONFIG, isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'
import type { AgentLaunchSettingsMutation } from '../../../shared/agent-launch/choices/agent-launch-settings'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  apimesBaseUrl,
  withApimesCodexArgs,
  withoutApimesCodexArgs
} from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  apimesEnvRemove,
  apimesEnvSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import {
  LEGACY_APIMES_LAUNCH_ENV,
  LEGACY_CODEX_PROVIDER_ID
} from '../../../shared/apimes/apimes-legacy-names'
import {
  applyMutations,
  currentUserArgs,
  userArgsMutation,
  type ApimesSettingsStore
} from './apimes-routing-settings'

function renamedLaunchEnv(settings: GlobalSettings): AgentLaunchSettingsMutation[] {
  return Object.keys(TUI_AGENT_CONFIG)
    .filter(isTuiAgent)
    .flatMap((agent) => {
      const env = resolveTuiAgentLaunchEnv(agent, settings)
      return Object.entries(LEGACY_APIMES_LAUNCH_ENV).flatMap(([legacy, current]) => {
        const value = env[legacy]
        if (value === undefined) {
          return []
        }
        const keep = current in env ? [] : [apimesEnvSet(agent, current, value)]
        return [...keep, apimesEnvRemove(agent, legacy)]
      })
    })
}

/** Renames the saved APIMes routing from before the rename; returns whether anything changed. */
export function migrateLegacyApimesRouting(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): boolean {
  const settings = store.getSettings()
  const envMutations = renamedLaunchEnv(settings)
  const codexArgs = currentUserArgs(settings, 'codex')
  const ownCodexArgs = withoutApimesCodexArgs(codexArgs, LEGACY_CODEX_PROVIDER_ID)
  if (envMutations.length === 0 && ownCodexArgs === codexArgs) {
    return false
  }
  applyMutations(store, (current) => [
    ...envMutations,
    ...(ownCodexArgs === codexArgs
      ? []
      : [userArgsMutation(current, withApimesCodexArgs(ownCodexArgs, baseUrl))])
  ])
  return true
}
