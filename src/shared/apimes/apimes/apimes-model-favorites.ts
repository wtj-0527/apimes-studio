import { apimesFavoriteModelId } from './apimes-agent-wiring'
import { apimesModelSection } from './apimes-model-sections'
import { providerModelId, routesModelPerChat } from './apimes-model-route'

export type ModelFavoriteState = {
  pins: string[]
  recent: string[]
  revision: number
  /** The chat runs on someone else's computer: a pin it lacks isn't theirs to list as missing. */
  elsewhere?: true
}
export type FavoriteAction = 'pin' | 'unpin' | 'remove' | 'record'
export type FavoriteEdit = { action: FavoriteAction; key: string }
export const MAX_PINS = 50
export const MAX_KEY = 1024
export const HISTORY_SIZE = 20

type Model = { description?: string; hidden?: boolean } & ({ value: string } | { id: string })

export function favoriteKey(agent: string, model: Model): string {
  const value = 'value' in model ? model.value : model.id
  const source = apimesModelSection({ value, description: model.description }, agent)
  // Official bare ids become own/<id> when both accounts are signed in.
  const id = source === 'own' && routesModelPerChat(agent) ? providerModelId(value) : value
  return `${source}:${id}`
}

// RPC edits keep the picker id so older hosts can still apply them.
export function canonicalFavoriteKey(agent: string, key: string): string {
  return key.startsWith('apimes:') ? `apimes:${apimesFavoriteModelId(agent, key.slice(7))}` : key
}

export function updateFavorites(
  state: ModelFavoriteState,
  { action, key }: FavoriteEdit,
  trimHistory: (keys: string[]) => string[] = (keys) => keys.slice(0, HISTORY_SIZE)
): ModelFavoriteState {
  const pins = state.pins.filter((item) => item !== key)
  return {
    revision: state.revision + 1,
    pins: action === 'pin' ? [key, ...pins] : action === 'record' ? state.pins : pins,
    recent:
      action === 'record'
        ? trimHistory([key, ...state.recent])
        : action === 'remove'
          ? state.recent.filter((item) => item !== key)
          : state.recent
  }
}

export function frequentModels<T extends Model>(
  agent: string,
  models: readonly T[],
  state?: ModelFavoriteState
) {
  const available = new Map<string, T>()
  const pins = new Set(state?.pins)
  const counts = new Map<string, number>()
  if (state) {
    for (const item of models) {
      if (!item.hidden) {
        available.set(canonicalFavoriteKey(agent, favoriteKey(agent, item)), item)
      }
    }
    for (const key of state.recent) {
      if (!pins.has(key) && available.has(key)) {
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }
  // Stable ties keep the first occurrence in the newest-first window.
  const ranked = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([key]) => key)
  const rows = [...pins, ...ranked].flatMap((key) => available.get(key) ?? [])
  const unavailable = state?.elsewhere
    ? []
    : [...pins].filter((key) => key.startsWith('own:') && !available.has(key))
  return { rows, pins, unavailable, keys: new Set(rows.map((row) => favoriteKey(agent, row))) }
}

export type FavoriteClient = {
  pinned: (key: string) => boolean
  failed: boolean
  state: ModelFavoriteState
  edit: (action: FavoriteAction, key: string) => void
}

export type ModelTab = 'frequent' | 'apimes' | 'own'

export function modelSearchPriority(
  choice: { label: string; value: string },
  query: string,
  frequent: ReadonlySet<string>
) {
  const term = query.trim().toLowerCase()
  const exact = choice.value.toLowerCase() === term || choice.label.toLowerCase() === term
  return (exact ? 2 : 0) + (frequent.has(choice.value) ? 1 : 0)
}
