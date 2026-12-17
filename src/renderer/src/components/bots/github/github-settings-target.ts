import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { botHostTarget } from '@/lib/bot-hosts'
import { INTEGRATION_SETTING_TARGET_IDS } from '../../settings/integrations/integrations-search'

let pending: ExecutionHostId | null = null
const listeners = new Set<() => void>()

export function revealGitHubSettings(hostId: ExecutionHostId): void {
  pending = hostId
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({
    pane: 'integrations',
    repoId: null,
    hostScope: botHostTarget(hostId),
    sectionId: INTEGRATION_SETTING_TARGET_IDS.githubEvents
  })
  openSettingsPage()
  listeners.forEach((listener) => listener())
}

export function useGitHubSettingsTarget(hostId: ExecutionHostId, shown: boolean) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!shown) {
      return
    }
    let frame: number | undefined
    function reveal(): void {
      if (pending !== hostId) {
        return
      }
      frame = requestAnimationFrame(() => {
        if (pending === hostId && ref.current) {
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
  }, [hostId, shown])
  return ref
}
