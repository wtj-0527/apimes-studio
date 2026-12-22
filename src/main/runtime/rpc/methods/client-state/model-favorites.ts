import {
  canonicalFavoriteKey,
  updateFavorites,
  HISTORY_SIZE,
  MAX_PINS,
  type FavoriteEdit,
  type ModelFavoriteState
} from '../../../../../shared/apimes/apimes/apimes-model-favorites'
import { ModelFavoritesReply } from '../../../../../shared/rpc-contract/client-ui/model-favorites-params'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'

type Store = Record<string, ModelFavoriteState>
const shared = '$shared'
const ownPrefix = (agent: string) => `own:${agent}:`
function storageKey(agent: string, key: string) {
  return key.startsWith('own:') ? ownPrefix(agent) + key.slice(4) : canonicalFavoriteKey(agent, key)
}

// V1 has no timestamps. Interleave equal ranks in agent order and retain repeat uses within an agent.
function migrate(all: Store): ModelFavoriteState {
  const entries = Object.keys(all)
    .filter(isTuiAgent)
    .sort()
    .flatMap((agent) => {
      const state = ModelFavoritesReply.safeParse(all[agent]).data
      return state ? [{ agent, state, counts: new Map<string, number>() }] : []
    })
  const pins = new Set<string>()
  const recent: string[] = []
  const occurrences = new Map<string, number>()
  for (let i = 0; i < MAX_PINS; i++) {
    for (const { agent, state, counts } of entries) {
      const pin = state.pins[i]
      if (pin) {
        pins.add(storageKey(agent, pin))
      }
      const item = state.recent[i]
      if (!item) {
        continue
      }
      const key = storageKey(agent, item)
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      if (count > (occurrences.get(key) ?? 0)) {
        recent.push(key)
        occurrences.set(key, count)
      }
    }
  }
  return {
    pins: [...pins],
    recent: limitHistory(recent),
    revision: Math.max(0, ...entries.map(({ state }) => state.revision))
  }
}

function limitHistory(keys: string[]) {
  const sizes = new Map<string, number>()
  return keys.filter((key) => {
    const scope = key.startsWith('apimes:') ? 'apimes' : key.slice(0, key.indexOf(':', 4))
    const size = (sizes.get(scope) ?? 0) + 1
    sizes.set(scope, size)
    return size <= HISTORY_SIZE
  })
}

function apply(state: ModelFavoriteState, agent: string, edit: FavoriteEdit) {
  const key = storageKey(agent, edit.key)
  if (edit.action === 'pin' && !state.pins.includes(key)) {
    const prefix = key.startsWith('own:') ? ownPrefix(agent) : 'apimes:'
    if (state.pins.filter((item) => item.startsWith(prefix)).length >= MAX_PINS) {
      return null
    }
  }
  return updateFavorites(state, { ...edit, key }, limitHistory)
}

export function modelFavorites(all: Store = {}, agent: string, edit?: FavoriteEdit) {
  const current = all[shared] ?? migrate(all)
  const state = edit ? apply(current, agent, edit) : current
  if (!state) {
    return null
  }
  const own = ownPrefix(agent)
  const project = (keys: string[]) =>
    keys.flatMap((key) =>
      key.startsWith(own)
        ? [`own:${key.slice(own.length)}`]
        : key.startsWith('apimes:')
          ? [key]
          : []
    )
  const pins = project(state.pins)
  const recent = project(state.recent).slice(0, HISTORY_SIZE)

  // Old phones only understand picker ids seen on this agent and at most 50 pins.
  const previous = ModelFavoritesReply.safeParse(all[agent]).data
  const aliases = new Map<string, string>()
  for (const key of [
    ...(previous?.recent ?? []),
    ...(previous?.pins ?? []),
    ...(edit ? [edit.key] : [])
  ]) {
    aliases.set(canonicalFavoriteKey(agent, key), key)
  }
  const legacy = (keys: string[]) =>
    keys.flatMap((key) => (key.startsWith('own:') ? key : (aliases.get(key) ?? [])))
  const local = {
    revision: state.revision,
    pins: legacy(pins).slice(0, MAX_PINS),
    recent: legacy(recent)
  }
  return {
    store: { ...all, [shared]: state, [agent]: local },
    reply: { ...local, merged: { pins, recent } }
  }
}
