// APIMes fork layer (docs/apimes/FORK.md): launch-environment edits for APIMes routing. Apart from
// apimes-agent-wiring.ts so the wiring (read by the agent catalog, which mobile also compiles) pulls
// in no launch-settings code.
import type { AgentLaunchSettingsMutation } from '../../agent-launch/choices/agent-launch-settings'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'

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
