import { useCallback, useState } from 'react'
import type { TuiAgent } from '#shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '#shared/agent-launch/picker/agent-launch-picker'
import { agentPickerModels } from '#shared/agent-launch/picker/agent-launch-picker-catalog'
import {
  favoriteKey,
  type FavoriteClient,
  type ModelTab
} from '#shared/apimes/apimes/apimes-model-favorites'

/** Which account tab each agent's models show, and the favorites behind those tabs. */
export function useAgentModelTabs() {
  const [tabs, setTabs] = useState<ReadonlyMap<TuiAgent, ModelTab>>(new Map())
  const [favorites, setFavorites] = useState<ReadonlyMap<TuiAgent, FavoriteClient>>(new Map())
  const readFavorites = useCallback((of: TuiAgent, client: FavoriteClient | undefined) => {
    setFavorites((from) => {
      if (from.get(of) === client) {
        return from
      }
      const next = new Map(from)
      if (client) {
        next.set(of, client)
      } else {
        next.delete(of)
      }
      return next
    })
  }, [])
  return {
    tabs,
    favorites,
    readFavorites,
    setTab: (of: TuiAgent, tab: ModelTab): void => setTabs((from) => new Map(from).set(of, tab)),
    resetTab: (of: TuiAgent): void =>
      setTabs((from) => new Map([...from].filter(([agent]) => agent !== of))),
    recordPick: (
      entry: AgentPickerEntry,
      model: string | null | undefined,
      current: { agent: TuiAgent; model?: string | null } | undefined
    ): void => {
      const listed = agentPickerModels(entry).find(({ id }) => id === model)
      if (listed && (entry.agent !== current?.agent || model !== current.model)) {
        favorites.get(entry.agent)?.edit('record', favoriteKey(entry.agent, listed))
      }
    }
  }
}
