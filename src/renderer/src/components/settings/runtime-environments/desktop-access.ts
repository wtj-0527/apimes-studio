import { useSyncExternalStore } from 'react'
import type { DesktopView, DesktopCommand } from '../../../../../shared/apimes/desktop-remote'

export function normalizeDesktopPairingInput(input: string): string {
  const value = input.trim()
  return value.includes('://') ? value : value.replace(/\s+/g, '')
}

export async function desktopRequest(command: DesktopCommand): Promise<DesktopView> {
  try {
    return (await window.api.runtimeEnvironments.desktopRemote?.(command)) ?? { enabled: false }
  } catch {
    return { enabled: false }
  }
}

let access: DesktopView = { enabled: false }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
async function refresh(id: number) {
  const next = await desktopRequest({ action: 'list' })
  if (id !== generation) {
    return
  }
  if (JSON.stringify(access) !== JSON.stringify(next)) {
    access = next
    for (const listener of listeners) {
      listener()
    }
  }
  timer = setTimeout(() => void refresh(id), next.enabled ? 2000 : 10000)
}
export async function refreshDesktopAccess() {
  if (listeners.size) {
    clearTimeout(timer)
    await refresh(++generation)
  }
  return access
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refreshDesktopAccess()
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      generation++
      clearTimeout(timer)
      access = { enabled: false }
    }
  }
}
export function useDesktopAccess() {
  return useSyncExternalStore(subscribe, () => access)
}
