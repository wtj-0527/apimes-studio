// APIMes fork layer (docs/apimes/FORK.md): Claude Code on an endpoint of the user's own. Settings that
// point Claude Code elsewhere (`env.ANTHROPIC_BASE_URL` to DeepSeek's Anthropic API, with
// `ANTHROPIC_MODEL` and the `ANTHROPIC_DEFAULT_*_MODEL` aliases) still get Claude's own list from
// the CLI, names that endpoint does not serve. The models Claude Code runs there are the ones its
// settings name, so the listing of its own account shows those (王总 12-12). Anthropic's API and
// APIMes keep the CLI's list.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { apimesBaseUrl, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'

/** The variables naming the models Claude Code runs, the main one first. */
const MODEL_ENV = [
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL'
]

type Env = Readonly<Record<string, unknown>>

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isOwnEndpoint(endpoint: string, apimes: string): boolean {
  try {
    const url = new URL(endpoint)
    return url.hostname !== 'api.anthropic.com' && trimBaseUrl(endpoint) !== trimBaseUrl(apimes)
  } catch {
    return false
  }
}

/** The models Claude Code runs on an endpoint of the user's own: its settings' `env` first, then
 *  the launch environment; null on Anthropic's API, APIMes, or with no model named. */
export function claudeOwnEndpointModels(
  settingsEnv: Env | null,
  env: Env,
  apimes: string = apimesBaseUrl()
): string[] | null {
  const read = (name: string) => text(settingsEnv?.[name]) ?? text(env[name])
  const endpoint = read('ANTHROPIC_BASE_URL')
  if (!endpoint || !isOwnEndpoint(endpoint, apimes)) {
    return null
  }
  const models: string[] = []
  for (const name of MODEL_ENV) {
    const model = read(name)
    if (model && !models.includes(model)) {
      models.push(model)
    }
  }
  return models.length > 0 ? models : null
}

/** Claude Code's listing with its own endpoint's models in place of Claude's names. */
export function withClaudeOwnEndpointModels(
  listed: AgentSessionModelOption[],
  settingsEnv: Env | null,
  env: Env
): AgentSessionModelOption[] {
  const own = isApimesForkActive() ? claudeOwnEndpointModels(settingsEnv, env) : null
  if (!own) {
    return listed
  }
  return own.map((id, index) => ({
    id,
    label: id,
    isDefault: index === 0,
    efforts: [],
    declaredDefaultEffort: null
  }))
}
