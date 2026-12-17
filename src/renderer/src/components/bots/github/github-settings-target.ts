import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { openBotSettingsPage } from '../bot-settings-open'

let pending: ExecutionHostId | null = null
const listeners = new Set<() => void>()

export function revealGitHubSettings(hostId: ExecutionHostId, botId?: string): void {
  pending = hostId
  if (botId) {
    openBotSettingsPage(botId, 'github')
  } else {
    const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
    openSettingsTarget({ pane: 'bots', repoId: null })
    openSettingsPage()
  }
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
