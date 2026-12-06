// Mes fork layer (docs/mes/FORK.md): APIMes Studio shows only the agents it routes to APIMes. The
// rest stay in the catalog types (upstream sync) but count as disabled everywhere a launch, picker
// or detection asks, without landing in the user's own disabledTuiAgents, so wiring an agent
// (apimes-agent-wiring.ts) shows it again. Coverage: wtj-0527/apimes-studio#50.
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isMesForkActive } from '../../branding/mes-fork-mode'
import { ALL_TUI_AGENTS } from '../../agent-launch/catalog/tui-agent-display-names'
import {
  APIMES_AGENT_WIRING,
  APIMES_ANTHROPIC_ENV_AGENTS,
  APIMES_KEY_ENV_AGENTS
} from './apimes-agent-wiring'

const ROUTED: ReadonlySet<string> = new Set([
  ...Object.keys(APIMES_AGENT_WIRING),
  ...APIMES_ANTHROPIC_ENV_AGENTS,
  ...APIMES_KEY_ENV_AGENTS
])

const HIDDEN: readonly TuiAgent[] = ALL_TUI_AGENTS.filter((agent) => !ROUTED.has(agent))

const HIDDEN_NAMES: ReadonlySet<string> = new Set(HIDDEN)

/** Agents APIMes Studio hides: no APIMes routing (none in upstream test mode). */
export function apimesHiddenAgents(): readonly TuiAgent[] {
  return isMesForkActive() ? HIDDEN : []
}

export function isApimesHiddenAgent(agent: string): boolean {
  return isMesForkActive() && HIDDEN_NAMES.has(agent)
}
