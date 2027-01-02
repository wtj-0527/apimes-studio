import type { RelayConfig } from '../config.js'
import { signedOut } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import type { Forwarding } from '../forwarder/forwarding.js'
import type { EndedSessions } from './ended-sessions.js'
import { startRelayAccountReport, type RelayAccountReportDeps } from './relay-account-report.js'

/** Starts what a cell exchanges with APIMes: the ended sign-ins and the account report. */
export function startRelayAccountLink(
  config: RelayConfig,
  sessions: HostSessionRegistry,
  endedSessions: EndedSessions,
  forwarding: Pick<Forwarding, 'report' | 'stop'>,
  report: Pick<RelayAccountReportDeps, 'meter' | 'desktop' | 'health' | 'journal'>
) {
  const { cellId, accountReport: api } = config
  if (config.role === 'director' || !api) {
    return { beginShutdown: () => undefined, close: () => forwarding.stop() }
  }
  endedSessions.start(
    api,
    () => sessions.connectedAccounts(),
    (ended) => sessions.reviewSessions(signedOut(ended))
  )
  const stopReport = startRelayAccountReport({
    ...report,
    ...forwarding.report,
    cellId,
    url: api.url,
    secret: api.secret,
    activity: () => sessions.accountActivity(),
    closePhones: (userId, refusal) => sessions.closeAccountPhones(userId, refusal)
  })
  let flushing = false
  return {
    beginShutdown() {
      flushing = true
      endedSessions.stop()
      const flush = stopReport()
      if (report.journal) {
        forwarding.stop()
        return undefined
      }
      return (deadline: number) => flush(deadline).finally(() => forwarding.stop())
    },
    close() {
      if (!flushing) {
        stopReport()
        endedSessions.stop()
        forwarding.stop()
      }
    }
  }
}
