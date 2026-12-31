// APIMes fork layer (docs/apimes/FORK.md): the model menu's account tabs, by the rules of the composer's picker.
import type { TuiAgent } from '#shared/agent-launch/catalog/tui-agent'
import type {
  AgentPickerEntry,
  AgentPickerModel
} from '#shared/agent-launch/picker/agent-launch-picker'
import { agentPickerModels } from '#shared/agent-launch/picker/agent-launch-picker-catalog'
import { apimesModelAccount } from '#shared/apimes/apimes/apimes-model-account'
import {
  favoriteKey,
  frequentModels,
  type FavoriteClient,
  type ModelTab
} from '#shared/apimes/apimes/apimes-model-favorites'
import { providerModelId, routesModelPerChat } from '#shared/apimes/apimes/apimes-model-route'
import {
  apimesModelInitialSection,
  apimesModelSection,
  apimesModelTabbed
} from '#shared/apimes/apimes/apimes-model-sections'
import { modelSource } from '../ModelFavorites'

export type AgentModelFavorites = ReadonlyMap<TuiAgent, FavoriteClient>

export type AgentModelAccounts = {
  agent: TuiAgent
  active: ModelTab
  /** Undefined on a host that keeps no favorites, which gets no Frequent tab. */
  favorites?: FavoriteClient
  /** Pinned models the agent does not list now. */
  missing: string[]
  /** The open tab has no models. */
  empty: boolean
  onChange: (tab: ModelTab) => void
}

export type AgentModelFavorite = { client: FavoriteClient; modelKey: string; frequent: boolean }

const asChoice = ({ id, description }: AgentPickerModel) => ({ value: id, description })

// Asked for every row on every keystroke.
const tabbedEntries = new WeakMap<AgentPickerEntry, boolean>()

function agentModelTabbed(entry: AgentPickerEntry): boolean {
  let tabbed = tabbedEntries.get(entry)
  if (tabbed === undefined) {
    tabbed = apimesModelTabbed(agentPickerModels(entry).map(asChoice), entry.agent)
    tabbedEntries.set(entry, tabbed)
  }
  return tabbed
}

/** Whose account a model runs on, for agents that list two. */
export const agentModelSource = (
  entry: AgentPickerEntry,
  model: AgentPickerModel
): string | undefined =>
  agentModelTabbed(entry) ? modelSource(entry.agent, favoriteKey(entry.agent, model)) : undefined

/** A model id as its provider spells it, without the picker's `own/`. */
export const agentModelShownId = (agent: TuiAgent, id: string): string =>
  routesModelPerChat(agent) ? providerModelId(id) : id

export function agentModelFavorite(
  entry: AgentPickerEntry,
  model: AgentPickerModel,
  favorites: AgentModelFavorites | undefined,
  frequent = false
): AgentModelFavorite | undefined {
  const client = favorites?.get(entry.agent)
  return client && !model.hidden && agentModelTabbed(entry)
    ? { client, modelKey: favoriteKey(entry.agent, model), frequent }
    : undefined
}

/** The open tab and its models; undefined for an agent with one account. */
export function agentModelTab(
  entry: AgentPickerEntry,
  picked: ModelTab | undefined,
  current: string | undefined,
  favorites: FavoriteClient | undefined
): { tab: ModelTab; home: boolean; models: AgentPickerModel[]; missing: string[] } | undefined {
  if (!agentModelTabbed(entry)) {
    return undefined
  }
  const models = agentPickerModels(entry)
  const choices = models.map(asChoice)
  const unlisted = current !== undefined && !models.some(({ id }) => id === current)
  const opening =
    (unlisted ? apimesModelAccount(entry.agent, current) : null) ??
    apimesModelInitialSection(choices, current, entry.agent)
  const tab = picked === 'frequent' && !favorites ? opening : (picked ?? opening)
  if (tab === 'frequent') {
    const { rows, unavailable } = frequentModels(entry.agent, models, favorites?.state)
    return { tab, home: false, models: rows, missing: unavailable }
  }
  return {
    tab,
    home: tab === opening,
    models: models.filter((model) => apimesModelSection(asChoice(model), entry.agent) === tab),
    missing: []
  }
}
