import { exchange, openReportJournal } from './accounts/report-journal.js'
import type { Socket } from 'node:net'
import {
  formatAssignmentInventorySnapshot,
  readAssignmentInventorySnapshot
} from './assignment/assignment-inventory-snapshot.js'
import { readRegionCorrectionOutcomes } from './assignment/regional-rehome/region-correction-outcomes.js'
import { RelayAssignmentStore } from './assignment/assignment-store.js'
import { loadRelayConfig } from './config.js'
import { withForwardedReports } from './forwarder/forwarding.js'
import { readForwardingConfig } from './forwarder/forwarding-config.js'
import { startCellHeartbeat } from './cell/cell-heartbeat-client.js'
import {
  CELL_FLAG_DEFAULTS,
  CELL_FLAGS_APPLIED_EVENT,
  type CellFlags,
  cellFlagObjectName,
  cellFlagParser
} from './cell/control-flags/cell-flags.js'
import { startControlFlagChannel } from './cell/control-flags/relay-control-flag-channel.js'
import { startEdgeControl } from './edge-relay-control.js'
import { readCloudRunInstanceZone } from './process-lifecycle/cloud-run-instance-zone.js'
import { readSandboxTcpCounters } from './observability/sandbox-tcp-counters.js'
import {
  reconcileCellAdmissionAtStartup,
  roleOwnsAssignmentMaintenance
} from './cell/admission/cell-admission-startup.js'
import { openRelayDatabaseAtBoot } from './database/boot-database-open.js'
import {
  consumeRelayCellInventoryHold,
  consumeRelayDatabasePoolPressure,
  readRelayDatabasePoolPressure
} from './database/database.js'
import { runAssignmentCleanup } from './assignment/assignment-cleanup-steps.js'
import { listenHost } from './process-lifecycle/listen-host.js'
import { runRelayBackgroundOperation } from './process-lifecycle/relay-background-operation.js'
import { readPostgresLockWaitSample } from './database/postgres-lock-wait-sample.js'
import { jitteredSweepIntervalMs } from './process-lifecycle/relay-sweep-schedule.js'
import { observedRelayRequests } from './observability/relay-observability.js'
import { handleRelayUnhandledRejection } from './database/relay-database-rejection-fence.js'
import { startRegionalRehomeWorker } from './assignment/regional-rehome/regional-rehome-worker.js'
import { createRelayServer } from './relay-server.js'
import {
  formatRegisteredMigrationInventory,
  readRegisteredMigrationInventory
} from './assignment/migrations/registered-migration-inventory.js'

// Both read the cell's switch file once it exists; until then, the boot values.
let cellFlagsApplied: (() => CellFlags) | null = null
// Before anything can start a database promise.
process.on('unhandledRejection', (reason) =>
  handleRelayUnhandledRejection(reason, cellFlagsApplied?.().rejectionFence ?? true)
)
const forwarding = readForwardingConfig(process.env)
const config = withForwardedReports(loadRelayConfig(), forwarding)
const journal = openReportJournal(config, forwarding, process.env)
if (journal) {
  const capabilities=await exchange(journal.api, AbortSignal.timeout(10000), 'capabilities')
  if(forwarding?.nodes && capabilities.route_version!==2) { throw new Error('website must support relay fleet v2') }
}
const database = await openRelayDatabaseAtBoot({
  databaseUrl: config.databaseUrl,
  dataDir: config.dataDir,
  poolMax: config.databasePoolMax,
  applicationName: `apimes-relay/${config.role}/${config.cellId}`,
  appliesPostgresSchema: config.role !== 'cell',
  retiresSlowConnections: config.role !== 'cell',
  readTimeoutMarginOverrideMs: () => cellFlagsApplied?.().readTimeoutMarginMs
})
await reconcileCellAdmissionAtStartup(config, new RelayAssignmentStore(database))
// Never awaited: the cell listens on defaults (all off) until the first read lands.
const cellFlagChannel =
  config.role === 'cell'
    ? startControlFlagChannel({
        objectName: cellFlagObjectName(config.cellId),
        defaults: CELL_FLAG_DEFAULTS,
        parse: cellFlagParser(config.cellId),
        appliedEvent: CELL_FLAGS_APPLIED_EVENT
      })
    : null
cellFlagsApplied = cellFlagChannel ? () => cellFlagChannel.applied().flags : null
// Directors with an edge read director/edge.json; until it lands, mode on and the env rollout.
const edgeControl = config.role === 'director' && config.edge ? startEdgeControl() : undefined
const {
  server,
  beginShutdown,
  maintenanceStatus,
  queuedBytes,
  sessions,
  store,
  assignments,
  observability,
  runtimeCounts,
  connectionSnapshot,
  ready,
  cellIncarnation,
  shadowSeatPoller
} = createRelayServer(config, database, {
  cellFlags: cellFlagChannel?.applied,
  edgeControl,
  forwarding,
  journal
})
// Cloud Run sets K_SERVICE; GCE cells and local runs skip the metadata read.
if (process.env.K_SERVICE) {
  void readCloudRunInstanceZone().then((zone) => observability.setInstanceZone(zone))
  observability.setTcpCounterReader(() => readSandboxTcpCounters())
}
// Only assignment-maintenance owner reaps credentials; readers already enforce expiry, so cell-wide copies multiplied scans without changing answers.
const cleanupTimer = roleOwnsAssignmentMaintenance(config.role)
  ? setInterval(
      () =>
        void runRelayBackgroundOperation(
          () => store.cleanup(),
          '[apimes-relay] credential cleanup failed'
        ),
      jitteredSweepIntervalMs(30_000)
    )
  : null
const assignmentCleanupTimer = roleOwnsAssignmentMaintenance(config.role)
  ? setInterval(() => {
      void runAssignmentCleanup(assignments)
    }, jitteredSweepIntervalMs(30_000))
  : null
const inventorySnapshotTimer = roleOwnsAssignmentMaintenance(config.role)
  ? setInterval(() => {
      void runRelayBackgroundOperation(async () => {
        const snapshot = await readAssignmentInventorySnapshot(database, Date.now())
        for (const line of formatAssignmentInventorySnapshot(snapshot)) console.warn(line)
      }, '[apimes-relay] inventory snapshot failed')
    }, 60_000)
  : null
const migrationInventoryTimer = roleOwnsAssignmentMaintenance(config.role)
  ? setInterval(() => {
      void runRelayBackgroundOperation(async () => {
        const inventory = await readRegisteredMigrationInventory(database, Date.now())
        for (const line of formatRegisteredMigrationInventory(inventory)) console.warn(line)
        console.log(
          JSON.stringify({
            event: 'apimes_relay_region_correction_outcomes',
            observedAt: Date.now(),
            outcomes: await readRegionCorrectionOutcomes(database, Date.now())
          })
        )
      }, '[apimes-relay] migration inventory failed')
    }, 5 * 60_000)
  : null
// Directors only: one role's view covers every backend, and cells roll separately.
// Single-flight, so a slow database never stacks samples on the 3-slot pool.
let lockWaitSampling = false
const lockWaitSampleTimer = roleOwnsAssignmentMaintenance(config.role)
  ? setInterval(() => {
      if (database.dialect !== 'postgres' || lockWaitSampling) return
      lockWaitSampling = true
      void runRelayBackgroundOperation(async () => {
        observability.recordDatabaseLockWaitSample(await readPostgresLockWaitSample(database))
      }, '[apimes-relay] lock wait sample failed').finally(() => {
        lockWaitSampling = false
      })
    }, 5_000)
  : null
cleanupTimer?.unref()
assignmentCleanupTimer?.unref()
lockWaitSampleTimer?.unref()
inventorySnapshotTimer?.unref()
migrationInventoryTimer?.unref()
observability.start(() => ({
  ...runtimeCounts(),
  ...consumeRelayDatabasePoolPressure(database),
  ...consumeRelayCellInventoryHold(database)
}))
const regionalRehomeWorker = startRegionalRehomeWorker(config, assignments, {
  safetySnapshot: () => ({
    ...observability.regionalRehomeRuntimeSafety(),
    ...readRelayDatabasePoolPressure(database)
  })
})
const heartbeat = startCellHeartbeat(config, {
  ready,
  incarnation: cellIncarnation,
  observedRequests: () => observedRelayRequests(runtimeCounts()),
  connectionCounts: () => {
    const snapshot = connectionSnapshot()
    const counts = runtimeCounts()
    return {
      totalConnections: snapshot?.physicalConnections ?? counts.totalConnections,
      inFlightConnections: snapshot?.inFlightConnections ?? counts.inFlightConnections ?? 0,
      reservedConnectionUnits:
        snapshot?.reservedConnectionUnits ?? counts.reservedConnectionUnits ?? 0,
      enforcedConnectionUnits:
        snapshot?.enforcedConnectionUnits ??
        counts.enforcedConnectionUnits ??
        counts.totalConnections,
      inclusionWatermark: snapshot?.inclusionWatermark
    }
  },
  regionalRehomeSafety: () => ({
    ...observability.regionalRehomeRuntimeSafety(),
    ...readRelayDatabasePoolPressure(database)
  })
})

// Includes upgraded sockets, which closeAllConnections() does not reach.
const openSockets = new Set<Socket>()
server.on('connection', (socket: Socket) => {
  openSockets.add(socket)
  socket.once('close', () => openSockets.delete(socket))
})
const host = listenHost(process.env, config.role, forwarding?.side === 'forwarder')
server.listen({ port: config.port, host }, () => {
  console.log(
    `[apimes-relay] listening on ${config.publicUrl} (${host ?? 'every interface'}, port ${config.port})`
  )
})

// server.close() waits on every socket and stops header timeouts, so one silent TCP peer held exit until docker's SIGKILL.
const SHUTDOWN_SOCKET_GRACE_MS = 5_000
const SHUTDOWN_EXIT_BACKSTOP_MS = 10_000
const SHUTDOWN_POOL_SETTLE_DEADLINE_MS = 9_000
// pool.end() fails callers still queued for a client, so let checked-out and queued work settle first.
const databasePoolBusy = (): boolean => {
  const pool = readRelayDatabasePoolPressure(database)
  return pool.databasePoolWaiting > 0 || pool.databasePoolTotal > pool.databasePoolIdle
}
async function closeDatabaseAndExit(shutdownStartedAt: number): Promise<void> {
  while (databasePoolBusy() && Date.now() - shutdownStartedAt < SHUTDOWN_POOL_SETTLE_DEADLINE_MS) {
    await new Promise((resolveTick) => setTimeout(resolveTick, 50))
  }
  await database.close().catch(() => undefined)
  process.exit(0)
}
let shuttingDown = false
const shutdown = (): void => {
  if (shuttingDown) {
    return
  }
  if (journal && (!journal.sealed || !maintenanceStatus()?.ready)) {
    console.warn('[apimes-relay] shutdown refused: prepare maintenance first')
    return
  }
  shuttingDown = true
  const shutdownStartedAt = Date.now()
  const backstop = setTimeout(() => process.exit(0), SHUTDOWN_EXIT_BACKSTOP_MS)
  setTimeout(() => {
    for (const socket of openSockets) {
      socket.destroy()
    }
  }, SHUTDOWN_SOCKET_GRACE_MS).unref()
  if (cleanupTimer) clearInterval(cleanupTimer)
  if (assignmentCleanupTimer) clearInterval(assignmentCleanupTimer)
  if (inventorySnapshotTimer) clearInterval(inventorySnapshotTimer)
  if (migrationInventoryTimer) clearInterval(migrationInventoryTimer)
  if (lockWaitSampleTimer) clearInterval(lockWaitSampleTimer)
  observability.stop()
  heartbeat?.stop()
  regionalRehomeWorker?.stop()
  shadowSeatPoller?.stop()
  cellFlagChannel?.stop()
  edgeControl?.stop()
  const flush = beginShutdown()
  if (!flush) {
    backstop.unref()
  }
  sessions.drain(0)
  server.close(async () => {
    if (flush) {
      while (
        (openSockets.size > 0 || queuedBytes.current() > 0) &&
        Date.now() - shutdownStartedAt < SHUTDOWN_SOCKET_GRACE_MS
      ) {
        await new Promise((resolveTick) => setTimeout(resolveTick, 25))
      }
      await flush(shutdownStartedAt + SHUTDOWN_POOL_SETTLE_DEADLINE_MS)
    }
    await closeDatabaseAndExit(shutdownStartedAt)
  })
}
// A repeated signal must not fall through to Node's default immediate exit.
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
