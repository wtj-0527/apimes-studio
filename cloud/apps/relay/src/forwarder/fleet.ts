import { registration, registeredNode, attachJournal } from './registry.js'
import { PrimaryPath } from './primary-path.js'
import { placementKey } from './placement-migration.js'
import { z } from 'zod'
import { join } from 'node:path'
import { nodeId, type FleetNode } from './fleet-config.js'
import { RelayRoute } from './relay-route.js'
import { RelayRouteFile } from './relay-route-state.js'
import type { RelayIdentity } from '../credentials/credential-store.js'
import type { ForwarderReach } from './forwarder-reach.js'
import type { ReportJournal } from '../accounts/report-journal.js'

const count = z.number().int().nonnegative()
const policy = z.object({
  version: z.literal(2),
  revision: count,
  default_target: z.string(),
  overrides: z.record(z.string().regex(/^[1-9][0-9]*$/), z.string()),
  nodes: z.record(
    nodeId,
    z.object({
      registration: registration.optional(),
      maintenance: z.boolean().optional(),
      retired: z.boolean().optional(),
      withdrawn: z.boolean().optional(),
      withdraw_by: count.positive().optional(),
      revision: count,
      limit_bytes: count.positive().max(1e15),
      reset_day: count.min(1).max(28),
      disabled: z.boolean(),
      draining: z.boolean(),
      revoke_installed: z.boolean(),
      traffic_epoch: count
    })
  )
})
export class Fleet {
  readonly primaryPath = new PrimaryPath()
  readonly routes = new Map<string, RelayRoute>()
  private revision = -1
  private policyError?: string
  constructor(
    private readonly nodes: FleetNode[],
    private readonly dir: string,
    private readonly journal: ReportJournal,
    private readonly now: () => number = Date.now
  ) {
    for (const node of nodes) {
      const route = new RelayRoute(
        new RelayRouteFile(node.id === 'hk' ? dir : join(dir, 'nodes', node.id)),
        node.url,
        {},
        now,
        node.max_mbps * 250000,
        node
      )
      this.routes.set(node.id, route)
      if (route.disabled) {
        journal.disabledPeers.add(node.id)
      }
      this.revision = Math.max(this.revision, route.policyRevision)
    }
    const saved = journal.readRegistry()
    if (saved && !nodes.some((n) => n.generation)) {
      const previous = policy.parse(saved)
      this.reconcile(previous, true)
      this.revision = Math.max(this.revision, previous.revision)
      for (const [id, r] of this.routes) {
        if (r.node) {
          r.node.frozen = Boolean(previous.nodes[id]?.withdraw_by && !journal.peers.get(id)?.hasWriter())
          r.node.maintenance = previous.nodes[id]?.maintenance ?? false
        }
        if (r.disabled) {
          journal.disabledPeers.add(id)
        }
      }
    }
    const placed = new Map<string, RelayRoute>()
    const conflicts = new Map<string, RelayIdentity>()
    for (const r of this.routes.values()) {
      for (const host of r.reportable()) {
        if (!r.isPlaced(host)) {
          continue
        }
        const key = placementKey(host)
        const other = placed.get(key)
        if (other && other !== r) {
          conflicts.set(key, host)
        }
        placed.set(key, r)
      }
    }
    for (const host of conflicts.values()) {
      console.warn(JSON.stringify({ event: 'apimes_relay_conflicting_placement', ...host }))
      for (const route of this.routes.values()) {
        route.quarantine(host)
      }
    }
  }
  changed?: () => void
  private reconcile(p: z.infer<typeof policy>, restoring = false) {
    const add: FleetNode[] = []
    const remove: FleetNode[] = []
    const origins = new Set<string>()
    const saved = this.journal.readRegistry()
    if (saved && p.revision === saved.revision && JSON.stringify(p) !== JSON.stringify(policy.parse(saved))) {
      throw new Error('registry revision conflict')
    }
    if (saved && Object.keys(saved.nodes).some((id) => !p.nodes[id])) {
      throw new Error('incomplete registry')
    }
    const history = new Set<string>(saved?.history ?? [])
    for (const [id, cfg] of Object.entries(p.nodes)) {
      const prev = saved?.nodes[id]
      const generation = cfg.registration?.generation
      const token = JSON.stringify([id, generation])
      if (prev?.retired) {
        history.add(JSON.stringify([id, prev.registration?.generation]))
        if (!cfg.retired && (!generation || cfg.revision <= prev.revision)) {
          throw new Error('invalid rejoin')
        }
      }
      if (cfg.retired) {
        if (prev?.retired && generation !== prev.registration?.generation) {
          throw new Error('retired generation changed')
        }
        history.add(token)
      } else if (history.has(token)) {
        throw new Error('reused generation')
      }
      const old = this.routes.get(id)
      if (
        old &&
        old.node?.generation !== generation &&
        !(restoring && !old.node?.generation && history.has(JSON.stringify([id, undefined])))
      ) {
        throw new Error('missing registration')
      }
      if (
        cfg.withdraw_by &&
        (!generation ||
          cfg.retired ||
          cfg.disabled ||
          !cfg.draining ||
          cfg.maintenance ||
          [p.default_target, ...Object.values(p.overrides)].includes(id))
      ) {
        throw new Error('invalid freeze')
      }
      if (!restoring && old && cfg.retired) {
        if (cfg.withdrawn) {
          if (
            !generation ||
            !prev?.withdraw_by ||
            !old.node?.frozen ||
            old.node?.observed ||
            !prev?.draining ||
            old.node?.maintenance ||
            this.journal.peers.get(id)?.hasWriter() !== false
          ) {
            throw new Error('already used')
          }
        } else {
          if (
            !old.node?.maintenance ||
            old.status().review_unreadable ||
            old.status().fallback ||
            old.disabled ||
            !z.object({ sealed: z.literal(true) }).safeParse(old.node.evidence).success ||
            old.review.status() ||
            !old.status().healthy
          ) {
            throw new Error('unsealed')
          }
          this.requireAlternative(p, old)
        }
      }
      if (!restoring && old && !cfg.retired && cfg.maintenance && !old.node?.maintenance && !cfg.disabled) {
        if (!cfg.draining) {
          throw new Error('not draining')
        }
        this.requireAlternative(p, old)
      }
      if (cfg.withdrawn && !cfg.retired) {
        throw new Error('invalid withdrawal')
      }
      const url = cfg.registration?.url ?? old?.forwarderUrl
      if (url && !cfg.retired) {
        if (origins.has(url) || url === this.journal.schedulerUrl) {
          throw new Error('duplicate origin')
        }
        origins.add(url)
      }
      if (cfg.retired && !cfg.disabled) {
        throw new Error('invalid retirement')
      }
      if (
        cfg.registration &&
        old?.node?.generation === cfg.registration.generation &&
        (old.node.url !== cfg.registration.url ||
          old.node.capacity !== cfg.registration.capacity ||
          old.node.max_mbps !== cfg.registration.max_mbps)
      ) {
        throw new Error('registration changed')
      }
      if (old && (cfg.retired || cfg.registration?.generation !== old.node?.generation)) {
        if (
          !old.node ||
          old.reportable().length ||
          this.journal.peers.get(id)?.hasPendingPeer() ||
          old.node.inFlight
        ) {
          throw new Error('node still active')
        }
        remove.push(old.node)
      }
      if (!cfg.retired && cfg.registration && cfg.registration.generation !== old?.node?.generation) {
        add.push(registeredNode(id, cfg.registration, this.journal))
      }
    }
    const staged: { n: FleetNode; route: RelayRoute; peer: ReportJournal }[] = []
    try {
      for (const n of add) {
        const route = new RelayRoute(
          new RelayRouteFile(join(this.dir, 'nodes', n.id, n.generation!)),
          n.url,
          {},
          this.now,
          n.max_mbps * 250000,
          n
        )
        staged.push({ n, route, peer: attachJournal(this.journal, this.dir, n) })
      }
      if (
        !restoring &&
        (saved || Object.values(p.nodes).some((n) => n.registration || n.retired || n.maintenance))
      ) {
        this.journal.saveRegistry({ ...p, history: [...history] })
      }
    } catch (error) {
      for (const { peer } of staged) {
        peer.close()
      }
      throw error
    }

    for (const n of remove) {
      this.routes.get(n.id)?.stop(true)
      this.routes.delete(n.id)
      this.nodes.splice(this.nodes.indexOf(n), 1)
      const peer = this.journal.peers.get(n.id)
      if (peer && peer !== this.journal) {
        peer.close()
      }
      this.journal.peers.delete(n.id)
      this.journal.disabledPeers.delete(n.id)
    }
    for (const { n, route, peer } of staged) {
      this.journal.peers.set(n.id, peer)
      this.nodes.push(n)
      this.routes.set(n.id, route)
    }
    if (add.length || remove.length) {
      this.changed?.()
    }
  }
  private requireAlternative(p: z.infer<typeof policy>, old: RelayRoute) {
    const id = old.node!.id
    if ([p.default_target, ...Object.values(p.overrides)].includes(id)) {
      throw new Error('pinned')
    }
    const hosts = old.reportable().filter((h) => old.isPlaced(h))
    if (
      p.default_target === 'us' &&
      !Object.keys(p.overrides).length &&
      !this.journal.peers.get(id)?.desktopUsers().size
    ) {
      const path = this.primaryPath.snapshot(this.journal.paused)?.(hosts)
      if (path && path.until > this.now() && path.available >= Math.max(1, hosts.length)) {
        return
      }
    }
    const demand = new Map<string, number>()
    for (const host of hosts) {
      const target = p.overrides[host.userId] ?? p.default_target
      demand.set(target, (demand.get(target) ?? 0) + 1)
    }
    if (!demand.size) {
      demand.set(p.default_target, 1)
    }
    for (const [target, need] of demand) {
      const cfg = p.nodes[target],
        route = this.routes.get(target),
        node = route?.node,
        state = route?.status()
      if (
        !cfg ||
        cfg.disabled ||
        cfg.retired ||
        cfg.draining ||
        cfg.maintenance ||
        !node?.enabled ||
        !route ||
        !state?.healthy ||
        state.disabled ||
        state.fallback ||
        state.revision !== cfg.revision ||
        !node.evidence ||
        node.capacity - route.activeHosts < need ||
        state.traffic_bytes >= Math.min(node.limit_bytes, cfg.limit_bytes)
      ) {
        throw new Error('no capacity')
      }
    }
  }
  status() {
    const primary = this.primaryPath.snapshot(this.journal.paused)
    return {
      version: 2,
      registry: Boolean(
        process.env.APIMES_STUDIO_RELAY_REGISTRY_ROOT && process.env.APIMES_STUDIO_RELAY_REGISTRY_DOMAIN
      ),
      policy_error: this.policyError,
      revision: this.revision,
      primary_pending: this.journal.status().batches,
      nodes: Object.fromEntries(
        this.nodes.map((n) => {
          const route = this.routes.get(n.id)!
          const journal = this.journal.peers.get(n.id)!
          const used = n.generation && (n.observed || journal.hasWriter())
          return [
            n.id,
            {
              name: n.name,
              unused_generation: used ? undefined : n.generation,
              frozen_generation: n.frozen && !used ? n.generation : undefined,
              writer_generation: used ? n.generation : undefined,
              evidence: n.evidence,
              observed: n.observed,
              primary_path: journal.desktopUsers().size ? undefined : primary?.(route.reportable()),
              assigned_users: route
                .reportable()
                .filter((host) => route.isPlaced(host))
                .map((host) => host.userId),
              review_pending: Boolean(route.review.status()),
              maintenance: n.maintenance,
              url: n.url,
              enabled: n.enabled,
              capacity: n.capacity,
              assigned: route.activeHosts,
              max_bytes: n.limit_bytes,
              pending: route.settlement.identities().length + Number(journal.hasPendingPeer()) + (n.inFlight ?? 0),
              ...route.status()
            }
          ]
        })
      )
    }
  }
  private reject(input: unknown, reason: string) {
    if (this.policyError !== reason) {
      console.warn(JSON.stringify({ event: 'apimes_relay_policy_rejected', reason }))
    }
    this.policyError = reason
    const safety = z
      .object({ version: z.literal(2), revision: count, nodes: z.record(z.string(), z.unknown()) })
      .safeParse(input)
    if (!safety.success || safety.data.revision < this.revision) {
      return
    }
    for (const [id, route] of this.routes) {
      const stop = z
        .object({ disabled: z.literal(true), retired: z.literal(false).optional(), revision: count.optional() })
        .safeParse(safety.data.nodes[id])
      if (
        !stop.success ||
        safety.data.revision < route.policyRevision ||
        (stop.data.revision ?? route.retryRevision) < route.retryRevision
      ) {
        continue
      }
      this.journal.disabledPeers.add(id)
      try {
        route.stopAdmissions(safety.data.revision, stop.data.revision ?? route.retryRevision)
      } catch {
        console.error(JSON.stringify({ event: 'apimes_relay_disable_write_failed', cell: id }))
      }
    }
  }

  applySettings(input: unknown) {
    const parsed = policy.safeParse(input)
    if (!parsed.success) {
      return this.reject(input, 'invalid')
    }
    const p = parsed.data
    if (p.revision < this.revision || this.nodes.some((n) => this.routes.get(n.id)!.policyRevision > p.revision)) {
      return this.reject(input, 'stale')
    }
    if (this.nodes.some((n) => !p.nodes[n.id])) {
      return this.reject(input, 'missing')
    }
    const stale = this.nodes.some(({ id, enabled }) => {
      const route = this.routes.get(id)!
      const next = p.nodes[id]!
      if (next.revision < route.retryRevision) {
        return true
      }
      // An explicit stop wins ties on either clock, even after a partially rejected policy.
      return (
        enabled &&
        route.disabled &&
        !next.disabled &&
        (next.revision === route.retryRevision || p.revision === route.policyRevision)
      )
    })
    if (stale) {
      return this.reject(input, 'stale')
    }
    const entries = Object.entries(p.overrides)
    if (entries.length > 200) {
      return this.reject(input, 'accounts')
    }
    if (
      [p.default_target, ...Object.values(p.overrides)].some(
        (id) => id !== 'us' && (p.nodes[id]?.retired || (!this.routes.has(id) && !p.nodes[id]?.registration))
      )
    ) {
      return this.reject(input, 'unknown')
    }
    try {
      this.reconcile(p)
    } catch {
      return this.reject(input, 'registration')
    }
    this.policyError = undefined
    const failed: string[] = []
    for (const n of this.nodes) {
      const cfg = p.nodes[n.id]!
      n.frozen = Boolean(cfg.withdraw_by && !n.observed && !this.journal.peers.get(n.id)?.hasWriter())
      n.maintenance = cfg.maintenance ?? false
      // In all mode, this list excludes the users explicitly routed elsewhere.
      const all = n.id === p.default_target
      const accounts = entries.filter(([, target]) => (all ? target !== n.id : target === n.id)).map(([id]) => id)
      const r = this.routes.get(n.id)!
      try {
        r.applySettings({
          ...cfg,
          policyRevision: p.revision,
          disabled: !n.enabled || cfg.disabled,
          mode: all ? 'all' : accounts.length ? 'accounts' : 'us',
          accounts,
          limit_bytes: Math.min(n.limit_bytes, cfg.limit_bytes)
        })
      } catch {
        failed.push(n.id)
      }
      if (r.disabled) {
        this.journal.disabledPeers.add(n.id)
      } else {
        this.journal.disabledPeers.delete(n.id)
      }
    }
    if (failed.length) {
      throw new Error(`relay policy write failed for ${failed.join(',')}`)
    }
    this.primaryPath.policy(p.revision)
    this.revision = p.revision
  }
  reviewed(answer: unknown) {
    if (answer && typeof answer === 'object') {
      for (const [id, value] of Object.entries(answer)) {
        this.routes.get(id)?.reviewed(value)
      }
    }
  }
  get disabled() {
    return [...this.routes.values()].every((r) => r.disabled)
  }
  reportable() {
    return [...this.routes.values()].flatMap((r) => r.reportable())
  }
  reported(host: RelayIdentity, reach: ForwarderReach) {
    for (const r of this.routes.values()) {
      if (r.isPlaced(host) || r.awayFrom(host)) {
        r.reported(host, reach)
      }
    }
  }
  awayFrom(host: RelayIdentity) {
    return [...this.routes.values()].find((r) => r.awayFrom(host))?.awayFrom(host)
  }
  trouble(id: string) {
    for (const r of this.routes.values()) {
      if (r.coversUser(id)) {
        r.trouble(id)
      }
    }
  }
}
