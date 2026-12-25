const listeners = new Set<(id: string) => void>()
export function onDownloadHostRemoved(fn: (id: string) => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function removeHostDownloads(id: string) {
  void import('./download-results')
    .then(({ forgetDownloads }) => forgetDownloads(id))
    .catch(() => undefined)
  for (const fn of listeners) {
    fn(id)
  }
}
