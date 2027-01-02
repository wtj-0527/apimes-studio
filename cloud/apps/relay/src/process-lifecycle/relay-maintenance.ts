import { randomUUID } from 'node:crypto'
import type { ReportJournal } from '../accounts/report-journal.js'
import { sameSecret } from '../forwarder/forwarder-protocol.js'

type Counts = {
  totalConnections: number
  preAuthConnections: number
  controls: number
  splices: number
  pendingSplices: number
  queuedBytes: number
  inFlightConnections?: number
  reservedConnectionUnits?: number
}

export function relayMaintenance(
  journal: ReportJournal | undefined,
  runtimeCounts: () => Counts,
  pending: () => { metered: number; assigned: number; desktopQueued: number; forwarderDisabled?: boolean },
  /** Requests a stop does not wait for. */
  ignores: (request: Request) => boolean = () => false
) {
  let admission = randomUUID()
  const maintenanceStatus = () => {
    if (!journal) {
      return undefined
    }
    const counts = runtimeCounts()
    const state = journal.status()
    const { metered, assigned, desktopQueued, forwarderDisabled } = pending()
    const ready =
      state.paused &&
      state.confirmedEmpty &&
      !state.reporting &&
      !state.batches &&
      !state.pendingPeer &&
      !state.requests &&
      !state.bridges &&
      !desktopQueued &&
      !metered &&
      !assigned &&
      !counts.totalConnections &&
      !counts.preAuthConnections &&
      !counts.controls &&
      !counts.splices &&
      !counts.pendingSplices &&
      !counts.queuedBytes &&
      !counts.inFlightConnections &&
      !counts.reservedConnectionUnits
    return {
      ...counts,
      ...state,
      metered,
      assigned,
      desktopQueued,
      forwarderDisabled,
      ready,
      admission,
      pid: process.pid,
      generation: journal.generation,
      cell: journal.api.cell,
      topology: journal.topology
    }
  }
  if (journal?.topology === 'forwarder') {
    journal.ready = () => maintenanceStatus()?.ready === true && journal.remotePause
  }
  function handle(request: Request): Response | undefined {
    if (journal) {
      const path = new URL(request.url).pathname
      if (path.startsWith('/v1/admin/maintenance/')) {
        if (
          request.method !== 'POST' ||
          !sameSecret(request.headers.get('authorization') ?? '', `Bearer ${journal.admin}`)
        ) {
          return new Response(null, { status: 404 })
        }
        const command = path.slice('/v1/admin/maintenance/'.length)
        if (command === 'pause' && !journal.paused) {
          journal.setPaused(true)
        } else if (command === 'resume') {
          if (journal.remotePause || request.headers.get('x-relay-admission') !== admission) {
            return Response.json(maintenanceStatus(), { status: 409 })
          }
          journal.setPaused(false)
          admission = randomUUID()
        } else if (command === 'prepare') {
          if (!maintenanceStatus()?.ready) {
            return Response.json(maintenanceStatus(), { status: 409 })
          }
          journal.sealed = true
        } else if (command !== 'status' && command !== 'pause') {
          return new Response(null, { status: 404 })
        }
        return Response.json(maintenanceStatus())
      }
      if (
        (journal.sealed && path !== '/health') ||
        (journal.paused && (path === '/v1/assign' || path === '/v1/resolve'))
      ) {
        return new Response(null, { status: 503 })
      }
    }
    return undefined
  }
  async function serve(request: Request, answer: () => Promise<Response>): Promise<Response> {
    const response = handle(request)
    if (response) {
      return response
    }
    const counted = ignores(request) ? undefined : journal
    if (counted) {
      counted.requests++
    }
    try {
      return await answer()
    } finally {
      if (counted) {
        counted.requests--
      }
    }
  }
  return { maintenanceStatus, handle, serve }
}
