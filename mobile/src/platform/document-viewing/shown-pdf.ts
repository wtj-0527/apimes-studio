import type { File as FsFile } from 'expo-file-system'
import type { HostFileRequest } from '../host-file-handoff/native-host-file-handoff'

/** The PDF open in Android's in-app viewer. */
export type ShownPdf = {
  uri: string
  file: FsFile
  hostId: string
  request: HostFileRequest
  /** Already in the phone's save folder. */
  saved: boolean
}

let current: ShownPdf | null = null
const listeners = new Set<() => void>()
let closed: ((saved: boolean) => void)[] = []

function publish(next: ShownPdf | null) {
  current = next
  listeners.forEach((listener) => listener())
}

export function showPdf(pdf: ShownPdf): void {
  publish(pdf)
}

export function markShownPdfSaved(): void {
  if (current) {
    publish({ ...current, saved: true })
  }
}

export function closeShownPdf(): void {
  const saved = current?.saved === true
  publish(null)
  const waiting = closed
  closed = []
  waiting.forEach((settle) => settle(saved))
}

/** Resolves when the viewer is closed, with whether its file is saved on this phone. */
export function shownPdfClosed(): Promise<boolean> {
  return current ? new Promise((resolve) => closed.push(resolve)) : Promise.resolve(false)
}

export function subscribeShownPdf(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readShownPdf(): ShownPdf | null {
  return current
}
