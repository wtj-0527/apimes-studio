// APIMes fork layer (docs/apimes/FORK.md): Codex on a provider of the user's own. A config.toml that
// points Codex at another provider (`model_provider = "deepseek"` with its `[model_providers.*]`)
// still gets OpenAI's list from `model/list`, which that provider does not serve. The models
// Codex runs there are the ones the config names: its `model` and its profiles' models on the same
// provider. So the listing of Codex's own account shows those (王总 12-12); APIMes's own provider
// (`apimes`, apimes-agent-routing.ts) and OpenAI's keep Codex's list.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { CODEX_PROVIDER_ID } from '../../../shared/apimes/apimes/apimes-agent-routing'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'

const OPENAI_PROVIDER = 'openai'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** The models a config.toml (as `config/read` returns it) runs on its own provider, the configured
 *  one first; null when Codex runs on OpenAI or APIMes, whose models `model/list` names. */
export function codexOwnProviderModels(config: unknown): string[] | null {
  if (!isRecord(config)) {
    return null
  }
  const provider = text(config.model_provider)
  if (!provider || provider === OPENAI_PROVIDER || provider === CODEX_PROVIDER_ID) {
    return null
  }
  const providers = isRecord(config.model_providers) ? config.model_providers : {}
  const entry = providers[provider]
  // A provider that signs in with the OpenAI account serves OpenAI's models.
  if (isRecord(entry) && entry.requires_openai_auth === true) {
    return null
  }
  const models: string[] = []
  const add = (model: string | null) => {
    if (model && !models.includes(model)) {
      models.push(model)
    }
  }
  add(text(config.model))
  const profiles = isRecord(config.profiles) ? config.profiles : {}
  for (const profile of Object.values(profiles)) {
    if (isRecord(profile) && text(profile.model_provider) === provider) {
      add(text(profile.model))
    }
  }
  return models.length > 0 ? models : null
}

/** Codex's listing with its own provider's models in place of OpenAI's, the configured model as
 *  the default; unchanged when the config names no provider of its own. */
export function withCodexOwnProviderModels(
  listed: AgentSessionModelOption[],
  ownProviderModels: readonly string[] | undefined
): AgentSessionModelOption[] {
  if (!isApimesForkActive() || !ownProviderModels || ownProviderModels.length === 0) {
    return listed
  }
  return ownProviderModels.map((id, index) => ({
    id,
    label: id,
    isDefault: index === 0,
    efforts: [],
    declaredDefaultEffort: null
  }))
}
