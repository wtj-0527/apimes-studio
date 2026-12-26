import { AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS } from '../../../src/shared/agent-session/lifecycle/operations/agent-session-host-authority'
import { digest, selectionKey } from './share-directory'
import type { Batch, Target } from './model'
import type { ShareTarget } from './share-targets'
const inFlight = new Map<string, Promise<Target>>()
export function creationSessionId(batch: Pick<Batch, 'id'>, choice: ShareTarget) {
  const hex = digest(batch.id, selectionKey(choice))
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32)
  ].join('-')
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

type Attempt = { created: number; agent: string }
export async function prepareCreation(
  batch: Pick<Batch, 'id'>,
  choice: ShareTarget,
  previous: Attempt | undefined,
  selectAgent: () => Promise<string>,
  recover: (id: string) => Promise<boolean>,
  save: (attempt: Attempt) => Promise<unknown>
) {
  const id = creationSessionId(batch, choice)
  if (previous) {
    if (Date.now() - previous.created <= AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS) {
      return { kind: 'create' as const, id, ...previous }
    }
    if (await recover(id)) {
      return { kind: 'recovered' as const, id, ...previous }
    }
  }
  // Rotate the timestamped operation ID only. The session ID stays fenced across all attempts.
  const agent = await selectAgent()
  const attempt = { created: Date.now(), agent }
  await save(attempt)
  return { kind: 'create' as const, id, ...attempt }
}
