import type { SavedFolderResult } from '../../../modules/apimes-mobile-web-shell/src/index'

/** A saved file whose folder no app on this phone would open. */
export type UnopenedFolder = Omit<SavedFolderResult, 'opened'> & {
  uri: string
  name: string
  mime: string
}

let current: UnopenedFolder | null = null
const listeners = new Set<() => void>()

function publish(next: UnopenedFolder | null) {
  current = next
  listeners.forEach((listener) => listener())
}

/** Shows where the file is, over whatever screen is up. */
export function showUnopenedFolder(file: UnopenedFolder): void {
  publish(file)
}

export function dismissUnopenedFolder(): void {
  publish(null)
}

export function subscribeUnopenedFolder(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readUnopenedFolder(): UnopenedFolder | null {
  return current
}
