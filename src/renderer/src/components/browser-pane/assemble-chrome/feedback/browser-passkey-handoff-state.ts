import { useCallback, useSyncExternalStore } from 'react'
import type { BrowserPasskeyHandoffImport } from '#shared/browser/prompts/browser-passkey-handoff'

export type BrowserPasskeyHandoffPhase =
  /** The link is open in the other browser; waiting for the person to come back. */
  | { kind: 'waiting' }
  | { kind: 'importing' }
  | { kind: 'no-login' }
  /** The browser has older cookies for the site, so importing is still the person's call. */
  | { kind: 'no-new-login' }
  | { kind: 'failed'; reason: string }
  /** Imported, but the site still asks for a sign-in. */
  | { kind: 'refused' }

export type BrowserPasskeyHandoff = {
  /** The page this belongs to; the person moving on from it ends the handoff. */
  pageUrl: string
  returnUrl: string
  openedAt: number
  signInImport: BrowserPasskeyHandoffImport
  phase: BrowserPasskeyHandoffPhase
}

const handoffsByPageId = new Map<string, BrowserPasskeyHandoff>()
const listeners = new Set<() => void>()

export function setBrowserPasskeyHandoff(
  browserPageId: string,
  handoff: BrowserPasskeyHandoff | null
): void {
  if (handoff) {
    handoffsByPageId.set(browserPageId, handoff)
  } else if (!handoffsByPageId.delete(browserPageId)) {
    return
  }
  for (const listener of listeners) {
    listener()
  }
}

export function startBrowserPasskeyHandoff(
  browserPageId: string,
  handoff: Omit<BrowserPasskeyHandoff, 'openedAt' | 'phase'>
): void {
  setBrowserPasskeyHandoff(browserPageId, {
    ...handoff,
    openedAt: Date.now(),
    phase: { kind: 'waiting' }
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useBrowserPasskeyHandoff(browserPageId: string): BrowserPasskeyHandoff | null {
  const getSnapshot = useCallback(
    () => handoffsByPageId.get(browserPageId) ?? null,
    [browserPageId]
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
