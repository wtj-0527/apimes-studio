// Mes fork layer (docs/mes/FORK.md): APIMes is Mes's only AI provider, and only Claude Code and
// Codex can be routed through it (apimes-agent-routing.ts). Every other agent would run on its own
// provider account, so Mes treats it as disabled everywhere Orca asks whether an agent is enabled:
// agent pickers, the new-tab menu, automations and the default agent.
import { isMesForkActive } from '../../branding/mes-fork-mode'

/** The agents whose model traffic APIMes carries. */
export const APIMES_AGENTS: readonly string[] = ['claude', 'codex']

export function apimesCarriesAgent(agent: string): boolean {
  return !isMesForkActive() || APIMES_AGENTS.includes(agent)
}

/**
 * The model pickers (the chat composer's and the launch forms', e.g. 新建 bot) open on the agent
 * already chosen. Each APIMes agent lists every APIMes model (apimes-model-catalog.ts), so Mes drops
 * the agent tabs above that list.
 */
export function apimesChatPickerShowsAgentTabs(): boolean {
  return !isMesForkActive()
}
