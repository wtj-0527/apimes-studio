import type { OrchestrationDb } from '../../db/orchestration-db'

import { resolveStructuredWorkerIdentityForSession } from '../../terminal-authority/structured-sessions/structured-worker-authority'
import type { RemoteDispatchAttachmentRow } from '../../db/orchestration-records'

export function chatWorkerRemoteAttachment(
  sessionId: string,
  db: OrchestrationDb
): {
  target: { kind: 'remote'; attachment: RemoteDispatchAttachmentRow }
  worker: string
} | null {
  const worker = resolveStructuredWorkerIdentityForSession(sessionId, db)
  const attachment =
    worker?.paneKey && db.remoteStops.findActiveRemoteAttachmentForPane(worker.paneKey)
  return worker && attachment
    ? { target: { kind: 'remote', attachment }, worker: worker.handle }
    : null
}
