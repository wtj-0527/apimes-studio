import type { BrowserWindow } from 'electron'

// Coalesced opens and renderer recovery can bypass the startup caller's load observer.
export const loadedMainWindows = new WeakSet<BrowserWindow>()
