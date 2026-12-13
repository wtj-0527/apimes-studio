// APIMes fork layer (docs/apimes/FORK.md): a model pick keeps the chat's reasoning effort only where the
// new model offers it. APIMes's Claude models stop at max while its GPT models in Codex reach
// ultra, so ultra picked on a GPT model would otherwise follow the chat onto a Claude model (and
// the composer would keep showing it). The nearest level the new model offers takes its place.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { KNOWN_EFFORT_LEVELS } from '../../../shared/agent-session/options/view/effort-level-order'
import { structuredModelEfforts } from '../../../shared/agent-session/options/model-catalog/structured-agent-session-discovered-model'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'

const rank = (value: string): number => KNOWN_EFFORT_LEVELS.indexOf(value.toLowerCase())

/** The highest level `levels` offers at or below `effort`, else the model's default, else none. */
function nearestEffort(
  effort: string,
  levels: readonly string[],
  defaultEffort: string | undefined
): string | undefined {
  const ceiling = rank(effort)
  const below =
    ceiling < 0 ? [] : levels.filter((level) => rank(level) >= 0 && rank(level) <= ceiling)
  const nearest = below.sort((a, b) => rank(b) - rank(a))[0]
  if (nearest) {
    return nearest
  }
  return defaultEffort && levels.includes(defaultEffort) ? defaultEffort : undefined
}

/** The chat's options after `model` is picked: an effort the model does not offer moves to the
 *  nearest one it does, or is dropped so the model's own default applies. */
export function effortOnModelPick(
  options: Readonly<Record<string, string>>,
  model: string,
  models: readonly AgentSessionModelOption[] | undefined
): Record<string, string> {
  const effort = options.effort
  const row = models?.find((entry) => entry.id === model || entry.resolvedModel === model)
  if (!isApimesForkActive() || !effort || !row || row.effortsKnown === false) {
    return { ...options }
  }
  const levels = structuredModelEfforts(row).map((choice) => choice.value)
  if (levels.includes(effort)) {
    return { ...options }
  }
  const { effort: _dropped, ...rest } = options
  const next = nearestEffort(effort, levels, row.defaultEffort)
  return next ? { ...rest, effort: next } : rest
}
