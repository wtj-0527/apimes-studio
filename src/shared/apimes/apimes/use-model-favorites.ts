import type * as React from 'react'
import { isApimesForkActive } from '../../branding/apimes-fork-mode'
import type { FavoriteClient, FavoriteEdit, ModelFavoriteState } from './apimes-model-favorites'

type Request = (agent: string, edit?: FavoriteEdit) => Promise<ModelFavoriteState>

function favoritesFor(agent: string, request: Request) {
  let state: ModelFavoriteState | undefined
  let failed = false
  const listeners = new Set<() => void>()
  let snapshot: FavoriteClient | undefined
  const refresh = async (change?: FavoriteEdit) => {
    try {
      const next = await request(agent, change)
      if (state && state.revision > next.revision) {
        return
      }
      state = next
      failed = false
    } catch {
      // Older hosts have no preference methods. Leave their picker untouched.
      if (!change || change.action === 'record') {
        return
      }
      failed = true
    }
    if (state) {
      snapshot = { state, failed, edit: (action, key) => void refresh({ action, key }) }
      for (const listener of listeners) {
        listener()
      }
    }
  }
  return {
    refresh,
    read: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

/** Built with the caller's own React: desktop and the phone bundle each resolve a different copy. */
export function createModelFavoritesHook({
  useEffect,
  useMemo,
  useSyncExternalStore
}: Pick<typeof React, 'useEffect' | 'useMemo' | 'useSyncExternalStore'>) {
  return function useModelFavorites(agent: string | undefined, request: Request, open = true) {
    const scope = useMemo(() => favoritesFor(agent ?? '', request), [agent, request])
    const enabled = open && !!agent && isApimesForkActive()
    useEffect(() => {
      if (enabled) {
        void scope.refresh()
      }
    }, [scope, enabled])
    const client = useSyncExternalStore(scope.subscribe, scope.read)
    return enabled ? client : undefined
  }
}
