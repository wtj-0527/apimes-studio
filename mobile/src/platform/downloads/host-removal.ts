const listeners = new Set<(id: string) => void>()
export function onDownloadHostRemoved(fn: (id: string) => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function removeHostDownloads(id: string) {
  for (const fn of listeners) {
    fn(id)
  }
}
