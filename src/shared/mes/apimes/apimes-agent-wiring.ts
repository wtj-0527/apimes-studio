// Mes fork layer (docs/mes/FORK.md): which agents APIMes Studio routes to APIMes, and over which
// protocol. APIMes converts nothing between protocols: each model goes out in the protocol its
// family speaks (Claude models over Messages, GPT models over Responses, everything else over Chat
// Completions), so an agent only gets the APIMes models its own client protocol can carry. Agents
// not listed here keep running on their own provider login; APIMes adds nothing to their pickers.
import type { AgentLaunchSettingsMutation } from '../../agent-launch/choices/agent-launch-settings'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'

export type ApimesProtocol = 'messages' | 'responses' | 'chat'

/** The protocol a model is served over, from GET /v1/models `owned_by`. */
export function apimesModelProtocol(ownedBy: string | null | undefined): ApimesProtocol {
  const owner = ownedBy?.trim().toLowerCase() ?? ''
  if (owner === 'anthropic') {
    return 'messages'
  }
  return owner === 'openai' ? 'responses' : 'chat'
}

export type ApimesAgentWiring = {
  /** The protocols the agent's client speaks once routed. */
  protocols: readonly ApimesProtocol[]
  /** The id the agent's model picker passes to its CLI (Pi wants `provider/id`). */
  pickerModelId: (modelId: string) => string
}

const asIs = (modelId: string): string => modelId

/** Pi's custom provider id for APIMes in models.json (apimes-pi-models.ts). */
export const PI_APIMES_PROVIDER = 'apimes'

export const APIMES_AGENT_WIRING: Readonly<Partial<Record<string, ApimesAgentWiring>>> = {
  // Claude Code (and its Agent Teams panes) speak Anthropic Messages only.
  claude: { protocols: ['messages'], pickerModelId: asIs },
  'claude-agent-teams': { protocols: ['messages'], pickerModelId: asIs },
  // Codex speaks OpenAI Responses only.
  codex: { protocols: ['responses'], pickerModelId: asIs },
  // Pi picks the API per model in models.json, so it carries every APIMes model natively.
  pi: {
    protocols: ['messages', 'responses', 'chat'],
    pickerModelId: (modelId) => `${PI_APIMES_PROVIDER}/${modelId}`
  }
}

export function apimesAgentWiring(agent: string): ApimesAgentWiring | null {
  return Object.hasOwn(APIMES_AGENT_WIRING, agent) ? (APIMES_AGENT_WIRING[agent] ?? null) : null
}

/** Agents whose Anthropic environment carries the APIMes URL and key. */
export const APIMES_ANTHROPIC_ENV_AGENTS: readonly TuiAgent[] = ['claude', 'claude-agent-teams']

/** Agents that read the key from MES_APIMES_KEY (Codex's provider, Pi's models.json). */
export const APIMES_KEY_ENV_AGENTS: readonly TuiAgent[] = ['codex', 'pi']

/** Sets one variable in an agent's launch environment (Settings > Agents > Environment). */
export function apimesEnvSet(
  agent: TuiAgent,
  name: string,
  value: string
): AgentLaunchSettingsMutation {
  return { type: 'environment-set', agent, name, value }
}

export function apimesEnvRemove(agent: TuiAgent, name: string): AgentLaunchSettingsMutation {
  return { type: 'environment-remove', agent, name }
}
