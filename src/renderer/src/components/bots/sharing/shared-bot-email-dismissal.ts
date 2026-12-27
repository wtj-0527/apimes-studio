// Whether the sidebar still asks for the email check. The + menu and where agents are shared keep offering it.
import { useSyncExternalStore } from 'react'
import { useSharedBotsNeedEmail } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'

const DISMISSED_KEY = 'apimes.bots.emailPromptDismissed.v1'
const listeners = new Set<() => void>()
let dismissedNow = false

function readDismissed(): boolean {
  try {
    return dismissedNow || localStorage.getItem(DISMISSED_KEY) === '1'
  } catch {
    return dismissedNow
  }
}

export function dismissSharedBotEmailPrompt(): void {
  dismissedNow = true
  try {
    localStorage.setItem(DISMISSED_KEY, '1')
  } catch {
    // Storage unavailable: it stays away until the next launch.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSharedBotEmailPromptShown(): boolean {
  const dismissed = useSyncExternalStore(subscribe, readDismissed)
  return useSharedBotsNeedEmail() && !dismissed
}
