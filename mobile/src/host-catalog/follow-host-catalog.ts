import { subscribeHostListLoadRevision } from './host-list-load-sharing'
import type { HostCatalogEntry } from './host-profile'
import { loadHostCatalog } from './host-store'

/**
 * Reads the computers now and whenever the last read stops counting. A push can start the app while the
 * phone is locked: until the sign-in can be read, the computers it opened are left out. A failed read
 * gives null. Returns its stop.
 */
export function followHostCatalog(
  onRead: (catalog: HostCatalogEntry[] | null) => void
): () => void {
  let latest = 0
  const read = () => {
    latest += 1
    const mine = latest
    void loadHostCatalog()
      .catch(() => null)
      .then((catalog) => {
        if (mine === latest) {
          onRead(catalog)
        }
      })
  }
  const unsubscribe = subscribeHostListLoadRevision(read)
  read()
  return () => {
    latest += 1
    unsubscribe()
  }
}
