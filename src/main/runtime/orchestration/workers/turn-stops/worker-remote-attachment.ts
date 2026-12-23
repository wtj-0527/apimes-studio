import type { OrchestrationDb } from '../../db/orchestration-db'

import { resolveStructuredWorkerIdentityForSession } from '../../terminal-authority/structured-sessions/structured-worker-authority'
import type { WorkerTurnStopDispatch } from './worker-turn-stop-report'

export function chatWorkerRemoteAttachment(
  sessionId: string,
  db: OrchestrationDb
): { target: WorkerTurnStopDispatch; worker: string } | null {
  const worker = resolveStructuredWorkerIdentityForSession(sessionId, db)
  const attachment = worker?.paneKey && db.findActiveRemoteAttachmentForPane(worker.paneKey)
  return worker && attachment
    ? { target: { kind: 'remote', attachment }, worker: worker.handle }
    : null
}
