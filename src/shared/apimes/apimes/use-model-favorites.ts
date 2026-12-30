import type * as React from 'react'
import { isApimesForkActive } from '../../branding/apimes-fork-mode'
import {
  canonicalFavoriteKey,
  type FavoriteClient,
  type FavoriteEdit,
  type ModelFavoriteState
} from './apimes-model-favorites'

type Request = (
  agent: string,
  edit?: FavoriteEdit
) => Promise<ModelFavoriteState & { merged?: Pick<ModelFavoriteState, 'pins' | 'recent'> }>

const active = new Set<() => void>()

function favoritesFor(agent: string, request: Request) {
  let state: ModelFavoriteState | undefined
  let failed = false
  const listeners = new Set<() => void>()
  let snapshot: FavoriteClient | undefined
  let generation = 0
  const refresh = async (change?: FavoriteEdit) => {
    try {
      const started = generation
      const next = await request(agent, change)
      if (!change && started !== generation) {
        return
      }
      if (state && state.revision > next.revision) {
        return
      }
      if (!change && state?.revision === next.revision) {
        return
      }
      const normalize = (key: string) => canonicalFavoriteKey(agent, key)
      state = {
        revision: next.revision,
        ...(next.elsewhere ? { elsewhere: true as const } : {}),
        ...(next.merged ?? { pins: next.pins.map(normalize), recent: next.recent.map(normalize) })
      }
      failed = false
      if (change) {
        for (const read of active) {
          if (read !== invalidate) {
            read()
          }
        }
      }
    } catch {
      // Older hosts have no preference methods. Leave their picker untouched.
      if (!change || change.action === 'record') {
        return
      }
      failed = true
    }
    if (state) {
      const pins = new Set(state.pins)
      snapshot = {
        state,
        pinned: (key) => pins.has(canonicalFavoriteKey(agent, key)),
        failed,
        edit: (action, key) => void refresh({ action, key })
      }
      for (const listener of listeners) {
        listener()
      }
    }
  }
  // Discard reads started before an edit in another picker, even on a fresh agent scope.
  function invalidate() {
    generation++
    void refresh()
  }
  return {
    invalidate,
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
  return function useModelFavorites(
    agent: string | undefined,
    request: Request,
    open: boolean,
    visible: boolean
  ) {
    const scope = useMemo(() => favoritesFor(agent ?? '', request), [agent, request])
    const enabled = open && !!agent && isApimesForkActive()
    useEffect(() => {
      if (!enabled || !visible) {
        return undefined
      }
      active.add(scope.invalidate)
      // Only poll while visible. Back off when other devices leave the list unchanged.
      let stopped = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let delay = 2000
      async function sync() {
        const previous = scope.read()
        await scope.refresh()
        const current = scope.read()
        if (stopped || !current) {
          return
        }
        delay = previous === current ? Math.min(delay * 2, 15000) : 2000
        timer = setTimeout(() => void sync(), delay)
      }
      void sync()
      return () => {
        stopped = true
        clearTimeout(timer)
        active.delete(scope.invalidate)
      }
    }, [scope, enabled, visible])
    const client = useSyncExternalStore(scope.subscribe, scope.read)
    return enabled ? client : undefined
  }
}
