import type { RelayConfig } from '../config.js'
import { signedOut } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import type { EndedSessions } from './ended-sessions.js'
import { startRelayAccountReport, type RelayAccountReportDeps } from './relay-account-report.js'

/** Starts what a cell exchanges with APIMes: the ended sign-ins and the account report. */
export function startRelayAccountLink(
  cellId: string,
  api: NonNullable<RelayConfig['accountReport']>,
  sessions: HostSessionRegistry,
  endedSessions: EndedSessions,
  report: Pick<RelayAccountReportDeps, 'meter' | 'desktop' | 'health' | 'route' | 'batches'>
): () => void {
  endedSessions.start(
    api,
    () => sessions.connectedAccounts(),
    (ended) => sessions.reviewSessions(signedOut(ended))
  )
  const stopReport = startRelayAccountReport({
    ...report,
    cellId,
    url: api.url,
    secret: api.secret,
    activity: () => sessions.accountActivity(),
    closePhones: (userId, refusal) => sessions.closeAccountPhones(userId, refusal)
  })
  return () => {
    stopReport()
    endedSessions.stop()
  }
}
