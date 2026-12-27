const listeners = new Set<(id: string) => void>()
export function onDownloadHostRemoved(fn: (id: string) => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
/** `keepSaved` for a computer still on this phone: its files stay in the phone's folders, so their records do too. */
export function removeHostDownloads(id: string, options: { keepSaved?: boolean } = {}) {
  void import('./saved-media')
    .then(({ clearSavedMedia }) => clearSavedMedia(id))
    .catch(() => undefined)
  if (!options.keepSaved) {
    void import('./download-results')
      .then(({ forgetDownloads }) => forgetDownloads(id))
      .catch(() => undefined)
  }
  for (const fn of listeners) {
    fn(id)
  }
}
