import { OriginTable } from '../credentials/credential-origins.js'
import { Fleet } from './fleet.js'
import { RELAY_CLOSE_CODE } from '@apimes-cloud/relay-contract/close-codes'
import { RELAY_PHONE_AUTH_HEADER } from '@apimes-cloud/relay-contract/control-messages'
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
import { ForwarderKeys } from './forwarder-keys.js'
import { HopPlaces, type HopPlace } from './forwarder-limits.js'
import {
  FORWARDER_CELL_ID,
  FORWARDER_PATH,
  hopSource,
  RELAY_HOP_HEADER,
  type AdmitAnswer
} from './forwarder-protocol.js'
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
  fleet?: Fleet
  route?: RelayRoute
  /** What its account reports carry besides. */
  report?: Pick<RelayAccountReportDeps, 'route' | 'batches'>
  handle(request: Request): Promise<Response | undefined>
  start(sessions: HostSessionRegistry): void
  stop(): void
  /** Work for a relay nobody uses any more, which a planned stop does not wait for. */
  ignores(request: Request): boolean
  /** Where a phone the other relay carried over dialed from. */
  sourceOf(headers: IncomingHttpHeaders): string | undefined
  /** A place for a phone the other relay carries here: null refuses it, undefined is for any other. */
  enterHop(headers: IncomingHttpHeaders): HopPlace | null | undefined
  /** True when the phone was answered or carried over, and this relay is done with it. */
  takePhone(arrival: PhoneArrival): Promise<boolean>
}

type AssignmentOptions = ConstructorParameters<typeof RelayAssignmentStore>[2]

function whereElse(
  other: { url: string; hopKey: () => string; bridged?: (relay: WebSocket) => void },
  where: () => Promise<AdmitAnswer['kind'] | 'here'>
) {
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
      const relay = bridgePhone({ ...arrival, relayUrl: other.url, key: other.hopKey() })
      other.bridged?.(relay)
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
      ignores: () => false,
      sourceOf: () => undefined,
      enterHop: () => undefined,
      takePhone: async () => false
    }
  }
  if (config.role !== 'combined') {
    throw new Error('only a combined relay works with a forwarder')
  }
  if (setup.side === 'scheduler') {
    let fleet: Fleet | undefined
    let routes: Map<string, RelayRoute>
    if (setup.nodes) {
      if (!journal) {
        throw new Error('missing fleet journal')
      }
      fleet = new Fleet(setup.nodes, config.dataDir, journal, now)
      routes = fleet.routes
    } else {
      const single = new RelayRoute(
        new RelayRouteFile(config.dataDir),
        setup.url,
        setup.timing,
        now,
        setup.maxTrafficBytesPerSecond
      )
      routes = new Map([[FORWARDER_CELL_ID, single]])
    }
    const route = routes.values().next().value!
    const store = new RelayCredentialStore(
      database,
      now,
      config.cellId,
      new OriginTable(fleet ? config.cellId : undefined)
    )
    const assignments = new SchedulerAssignments(database, fleet?.routes ?? route, now, assignmentOptions)
    const createPeer = ([id, r]: [string, RelayRoute]) => {
      const node = setup.nodes ? r.node! : setup
      const keys = new ForwarderKeys(node.key, node.previous, now)
      const service = new ForwarderService(
        config,
        keys,
        r,
        assignments,
        store,
        fleet ? journal?.peers.get(id) : journal,
        now
      )
      const hops = new HopPlaces(now ?? Date.now)
      const bridges = new Set<WebSocket>()
      const bridged = (relay: WebSocket) => {
        bridges.add(relay)
        relay.once('close', () => bridges.delete(relay))
      }
      r.onDisabled({
        enforce: () => {
          service.closeBooks()
          hops.closeAll()
          bridges.forEach((relay) => relay.terminate())
        },
        revokeInstalled: (revision) => store.revokeInstalledBy(id, revision)
      })
      return { r, keys, service, hops, bridged }
    }
    let peers = [...routes].map(createPeer)
    let running: HostSessionRegistry | undefined
    if (fleet) {
      fleet.changed = () => {
        peers = [...routes].map((entry) => {
          const existing = peers.find((peer) => peer.r === entry[1])
          if (existing) {
            return existing
          }
          const created = createPeer(entry)
          if (running) {
            created.r.start(running)
          }
          return created
        })
      }
    }
    function peer(request: Request) {
      const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
      return token ? peers.find((p) => p.keys.accepts(token)) : undefined
    }
    const hop = (headers: IncomingHttpHeaders) =>
      headers[RELAY_HOP_HEADER] === undefined
        ? undefined
        : peers.find((p) => !p.r.node?.frozen && hopSource(p.keys.accepted(), headers) !== undefined)
    return {
      store,
      assignments,
      ...(fleet ? { fleet } : { route }),
      report: { route: fleet ?? route },
      handle: async (request) => {
        if (!new URL(request.url).pathname.startsWith(FORWARDER_PATH)) {
          return undefined
        }
        const selected = peer(request)
        return selected ? selected.service.handle(request) : Response.json({ error: 'not_found' }, { status: 404 })
      },
      start: (sessions) => {
        running = sessions
        fleet?.primaryPath.attach(sessions)
        peers.forEach((p) => p.r.start(sessions))
      },
      stop: () => peers.forEach((p) => p.r.stop()),
      ignores: (request) =>
        new URL(request.url).pathname.startsWith(FORWARDER_PATH) &&
        (fleet ? peer(request)?.r.disabled === true : route.disabled),
      sourceOf: (headers) => {
        const selected = hop(headers)
        if (!selected) {
          return undefined
        }
        const source = hopSource(selected.keys.accepted(), headers)
        return fleet && source ? `${selected.r.node!.id}:${source}` : source
      },
      enterHop: (headers) => {
        const selected = hop(headers)
        if (!selected) {
          return undefined
        }
        return selected.r.disabled || !headers[RELAY_PHONE_AUTH_HEADER] ? null : selected.hops.enter()
      },
      takePhone: async (arrival) => {
        if (!arrival.headers[RELAY_HOP_HEADER]) {
          fleet?.primaryPath.phone(arrival.phone)
        }
        if (!peers.some((p) => p.r.hasHost(arrival.relayHostId))) {
          return false
        }
        // Credential lookup uses the shared scheduler store. Only then select a peer.
        const owner = await peers[0]!.service
          .ownerOf(arrival.relayHostId, arrival.credential)
          .catch(() => false as const)
        if (owner === false) {
          arrival.phone.send(JSON.stringify({ type: 'relay-hello', ok: false, code: RELAY_CLOSE_CODE.DRAINING }))
          closeRelayWebSocket(arrival.phone, RELAY_CLOSE_CODE.DRAINING, 'unavailable')
          return true
        }
        if (!owner) {
          return false
        }
        const selected = peers.find((p) => p.r.isPlaced(owner))
        if (!selected) {
          return false
        }
        const { keys, bridged, service, r } = selected
        return whereElse({ url: r.forwarderUrl, hopKey: () => keys.forHops(), bridged }, () =>
          service.whereIs(owner, arrival.credential)
        )(arrival)
      }
    }
  }
  const client = new ForwarderClient(
    setup.url,
    setup.key,
    config,
    setup.trafficDir,
    setup.timing,
    setup.cell ? journal : undefined
  )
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
    ignores: () => false,
    sourceOf: (headers) => hopSource([setup.key], headers),
    enterHop: () => undefined,
    takePhone: async (arrival) =>
      await whereElse(
        { url: setup.url, hopKey: () => setup.key },
        async () => (await store.admit(arrival.relayHostId, arrival.credential)).kind
      )(arrival)
  }
}

/** A forwarder reports its accounts through the scheduler, which holds APIMes' secret. */
export function withForwardedReports(config: RelayConfig, setup: ForwardingConfig | undefined): RelayConfig {
  return setup?.side === 'forwarder'
    ? {
        ...config,
        accountReport: { url: `${setup.url}/v1/forwarder/site/report`, secret: setup.key }
      }
    : config
}
