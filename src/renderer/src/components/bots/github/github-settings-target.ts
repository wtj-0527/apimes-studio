import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { setBotSettingsPlace } from '../../../lib/bots/settings/bot-settings-place'

let pending: ExecutionHostId | null = null
const listeners = new Set<() => void>()

/** Settings › Bots, scrolled to the GitHub account of `hostId`'s account. */
export function revealGitHubSettings(hostId: ExecutionHostId): void {
  pending = hostId
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  // The Bots list, not a bot's own page the last visit left open.
  setBotSettingsPlace('page', null)
  openSettingsTarget({ pane: 'bots', repoId: null })
  openSettingsPage()
  listeners.forEach((listener) => listener())
}

/** `hostIds`: every computer whose bots this account's GitHub serves. */
export function useGitHubSettingsTarget(hostIds: readonly ExecutionHostId[], shown: boolean) {
  const key = hostIds.join('\n')
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!shown) {
      return
    }
    const ids: string[] = key.split('\n')
    let frame: number | undefined
    function reveal(): void {
      if (!pending || !ids.includes(pending)) {
        return
      }
      frame = requestAnimationFrame(() => {
        if (pending && ids.includes(pending) && ref.current) {
          ref.current.scrollIntoView({ block: 'center', behavior: motionSafeScrollBehavior() })
          pending = null
        }
      })
    }
    listeners.add(reveal)
    reveal()
    return () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
      }
      listeners.delete(reveal)
    }
  }, [key, shown])
  return ref
}
