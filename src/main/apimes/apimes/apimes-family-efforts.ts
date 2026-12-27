// APIMes fork layer (docs/apimes/FORK.md): the reasoning levels APIMes's Claude and GPT models take.
import type { ApimesProtocol } from '../../../shared/apimes/apimes/apimes-agent-wiring'

/** Claude models on APIMes take these reasoning levels (王总 12-05). */
const CLAUDE_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

/** GPT models take the same levels with Codex's descriptions, plus Ultra where the agent takes it
 *  (Codex; Claude Code's --effort and Pi's --thinking stop at max). */
const GPT_EFFORTS = [
  { value: 'low', label: 'Low', description: 'Fast responses with lighter reasoning' },
  {
    value: 'medium',
    label: 'Medium',
    description: 'Balances speed and reasoning depth for everyday tasks'
  },
  { value: 'high', label: 'High', description: 'Greater reasoning depth for complex problems' },
  {
    value: 'xhigh',
    label: 'Extra high',
    description: 'Extra high reasoning depth for complex problems'
  },
  { value: 'max', label: 'Max', description: 'Maximum reasoning depth for the hardest problems' }
]
const ULTRA_EFFORT = {
  value: 'ultra',
  label: 'Ultra',
  description: 'Maximum reasoning with automatic task delegation'
}

/** The levels of a Claude (Messages) or GPT model in `agent`. */
export function familyEfforts(agent: string, protocol: ApimesProtocol) {
  if (protocol === 'messages') {
    return CLAUDE_EFFORTS
  }
  return agent === 'codex' ? [...GPT_EFFORTS, ULTRA_EFFORT] : GPT_EFFORTS
}
