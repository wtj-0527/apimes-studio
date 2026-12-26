import { digest, selectionKey } from './share-directory'
import type { Batch, Target } from './model'
import type { ShareTarget } from './share-targets'
const inFlight = new Map<string, Promise<Target>>()
export function creationIdentity(batch: Pick<Batch, 'id' | 'created'>, choice: ShareTarget) {
  const hex = digest(batch.id, selectionKey(choice))
  return {
    created: Math.trunc(batch.created),
    id: [
      hex.slice(0, 8),
      hex.slice(8, 12),
      '4' + hex.slice(13, 16),
      '8' + hex.slice(17, 20),
      hex.slice(20, 32)
    ].join('-')
  }
}
export function resolveOnce(id: string, work: () => Promise<Target>) {
  const prior = inFlight.get(id)
  if (prior) {
    return prior
  }
  const pending = work().finally(() => inFlight.delete(id))
  inFlight.set(id, pending)
  return pending
}
