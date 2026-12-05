// Mes fork layer (docs/mes/FORK.md): which agents APIMes Studio routes to APIMes. Every routed
// agent offers every model of the signed-in plan and sends it over its own client protocol (Claude
// Code over Messages, Codex over Responses); APIMes's endpoints serve any model in each protocol.
// Pi picks the API per model, so each model goes out in its family's protocol (Claude models over
// Messages, GPT models over Responses, the rest over Chat Completions). Agents not listed here keep
// running on their own provider login; APIMes adds nothing to their pickers.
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
  /** The id the agent's model picker passes to its CLI (Pi wants `provider/id`). */
  pickerModelId: (modelId: string) => string
}

const asIs = (modelId: string): string => modelId

/** Pi's custom provider id for APIMes in models.json (apimes-pi-models.ts). */
export const PI_APIMES_PROVIDER = 'apimes'

export const APIMES_AGENT_WIRING: Readonly<Partial<Record<string, ApimesAgentWiring>>> = {
  claude: { pickerModelId: asIs },
  'claude-agent-teams': { pickerModelId: asIs },
  codex: { pickerModelId: asIs },
  // Pi names a model by its models.json provider.
  pi: { pickerModelId: (modelId) => `${PI_APIMES_PROVIDER}/${modelId}` }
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
