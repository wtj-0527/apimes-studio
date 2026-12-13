// APIMes fork layer (docs/apimes/FORK.md): a finished worker's session address uses the fork's prefix
// (apimes_session_id:), so crew-mutation-notifications.ts asks here which dock to invalidate.
import type { OrchestrationDb } from '../db/orchestration-db'
import { sessionAddressBody } from '../../../../shared/agent-session/identity/orca-session-address-prefix'

export function invalidateFinishedWorkerDock(
  db: Pick<OrchestrationDb, 'workerDockSources'>,
  message: { readonly type: string; readonly to_handle: string }
): void {
  const session = message.type === 'worker_done' ? sessionAddressBody(message.to_handle) : null
  if (session !== null) {
    db.workerDockSources?.invalidate(session)
  }
}
