import { RELAY_CLOSE_CODE } from '@apimes-cloud/relay-contract/close-codes'
import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { WebSocket } from 'ws'
import type { ReportJournal } from '../accounts/report-journal.js'
import type { RelayAccountReportDeps } from '../accounts/relay-account-report.js'
import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import type { RelayConfig } from '../config.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import { closeRelayWebSocket } from '../connections/relay-websocket-close.js'
import type { ProcessQueuedByteBudget } from '../connections/splice-forwarder.js'
import { RelayCredentialStore } from '../credentials/credential-store.js'
import type { RelayDatabase } from '../database/database.js'
import { ForwarderClient } from './forwarder-client.js'
import { ReportBatches } from './forwarder-settlement.js'
import { ForwarderService } from './forwarder-service.js'
import { ForwarderAssignments, ForwarderCredentials } from './forwarder-stores.js'
import { hopSource, RELAY_HOP_HEADER, type AdmitAnswer } from './forwarder-protocol.js'
import type { ForwardingConfig } from './forwarding-config.js'
import { bridgePhone } from './phone-bridge.js'
import { RelayRoute } from './relay-route.js'
import { RelayRouteFile } from './relay-route-state.js'
import { SchedulerAssignments } from './scheduler-assignments.js'

type PhoneArrival = {
  journal?: ReportJournal
  phone: WebSocket
  relayHostId: string
  credential: string
  /** The address the phone dialed from. */
  source: string
  headers: IncomingHttpHeaders
  budget: ProcessQueuedByteBudget
  dropLeadingFrame?: () => ((data: WebSocket.RawData, binary: boolean) => boolean) | undefined
}

/** What a relay that works with another one does differently. */
export type Forwarding = {
  store: RelayCredentialStore
  assignments: RelayAssignmentStore
  route?: RelayRoute
  /** What its account reports carry besides. */
  report?: Pick<RelayAccountReportDeps, 'route' | 'batches'>
  handle(request: Request): Promise<Response | undefined>
  start(sessions: HostSessionRegistry): void
  stop(): void
  /** Where a phone the other relay carried over dialed from. */
  sourceOf(headers: IncomingHttpHeaders): string | undefined
  /** True when the phone was answered or carried over, and this relay is done with it. */
  takePhone(arrival: PhoneArrival): Promise<boolean>
}

type AssignmentOptions = ConstructorParameters<typeof RelayAssignmentStore>[2]

function whereElse(other: ForwardingConfig, where: () => Promise<AdmitAnswer['kind'] | 'here'>) {
  return async (arrival: PhoneArrival): Promise<boolean> => {
    // Unknown is not refused: a refusal would make the phone drop its pairing.
    const kind = await where().catch(() => 'unavailable' as const)
    if (kind === 'here' || kind === 'reserved') {
      return false
    }
    if (arrival.journal?.paused) {
      closeRelayWebSocket(arrival.phone, RELAY_CLOSE_CODE.DRAINING, 'maintenance')
      return true
    }
    if (kind === 'bridge' && arrival.headers[RELAY_HOP_HEADER] === undefined) {
      bridgePhone({ ...arrival, relayUrl: other.url, key: other.key })
      return true
    }
    const code = {
      bridge: RELAY_CLOSE_CODE.DRAINING,
      unavailable: RELAY_CLOSE_CODE.DRAINING,
      moved: RELAY_CLOSE_CODE.WRONG_CELL,
      busy: RELAY_CLOSE_CODE.LIMIT_EXCEEDED,
      invalid: RELAY_CLOSE_CODE.BAD_OUTER_CREDENTIAL
    }[kind]
    arrival.phone.send(JSON.stringify({ type: 'relay-hello', ok: false, code }))
    closeRelayWebSocket(arrival.phone, code, 'not on this relay')
    return true
  }
}

export function createForwarding(
  config: RelayConfig,
  setup: ForwardingConfig | undefined,
  database: RelayDatabase,
  now: (() => number) | undefined,
  assignmentOptions: AssignmentOptions,
  journal?: ReportJournal
): Forwarding {
  if (!setup) {
    return {
      store: new RelayCredentialStore(database, now),
      assignments: new RelayAssignmentStore(database, now, assignmentOptions),
      handle: async () => undefined,
      start: () => {},
      stop: () => {},
      sourceOf: () => undefined,
      takePhone: async () => false
    }
  }
  if (config.role !== 'combined') {
    throw new Error('only a combined relay works with a forwarder')
  }
  if (setup.side === 'scheduler') {
    const route = new RelayRoute(new RelayRouteFile(config.dataDir), setup.url, setup.timing, now)
    const store = new RelayCredentialStore(database, now)
    const assignments = new SchedulerAssignments(database, route, now, assignmentOptions)
    const service = new ForwarderService(config, setup.key, route, assignments, store, journal)
    return {
      store,
      assignments,
      route,
      report: { route },
      handle: (request) => service.handle(request),
      start: (sessions) => route.start(sessions),
      stop: () => route.stop(),
      sourceOf: (headers) => hopSource(setup.key, headers),
      takePhone: async (arrival) =>
        await whereElse(setup, () => service.whereIs(arrival.relayHostId, arrival.credential))(
          arrival
        )
    }
  }
  const client = new ForwarderClient(setup.url, setup.key, config, setup.trafficDir, setup.timing)
  const store = new ForwarderCredentials(database, now, client)
  return {
    store,
    assignments: new ForwarderAssignments(database, client),
    report: { batches: new ReportBatches(randomUUID()) },
    // It knows no computers: asking it where one is would only mislead.
    handle: async (request) =>
      /^\/v1\/(assign|resolve|admin\/.*)$/.test(new URL(request.url).pathname)
        ? Response.json({ error: 'director_only' }, { status: 404 })
        : undefined,
    start: (sessions) => client.start(sessions),
    stop: () => client.stop(),
    sourceOf: (headers) => hopSource(setup.key, headers),
    takePhone: async (arrival) =>
      await whereElse(
        setup,
        async () => (await store.admit(arrival.relayHostId, arrival.credential)).kind
      )(arrival)
  }
}

/** A forwarder reports its accounts through the scheduler, which holds APIMes' secret. */
export function withForwardedReports(
  config: RelayConfig,
  setup: ForwardingConfig | undefined
): RelayConfig {
  return setup?.side === 'forwarder'
    ? {
        ...config,
        accountReport: { url: `${setup.url}/v1/forwarder/site/report`, secret: setup.key }
      }
    : config
}
