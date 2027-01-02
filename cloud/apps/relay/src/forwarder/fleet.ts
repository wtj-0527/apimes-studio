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
  readonly routes = new Map<string, RelayRoute>()
  private revision = -1
  private policyError?: string
  constructor(
    private readonly nodes: FleetNode[],
    dir: string,
    private readonly journal: ReportJournal,
    now?: () => number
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
  status() {
    return {
      version: 2,
      policy_error: this.policyError,
      revision: this.revision,
      primary_pending: this.journal.status().batches,
      nodes: Object.fromEntries(
        this.nodes.map((n) => {
          const route = this.routes.get(n.id)!
          const journal = this.journal.peers.get(n.id)!
          return [
            n.id,
            {
              name: n.name,
              url: n.url,
              enabled: n.enabled,
              capacity: n.capacity,
              assigned: route.activeHosts,
              max_bytes: n.limit_bytes,
              pending: route.settlement.identities().length + Number(journal.hasPendingPeer()),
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
        .object({ disabled: z.literal(true), revision: count.optional() })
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
    if (
      p.revision < this.revision ||
      this.nodes.some((n) => this.routes.get(n.id)!.policyRevision > p.revision)
    ) {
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
      return enabled && route.disabled && !next.disabled &&
        (next.revision === route.retryRevision || p.revision === route.policyRevision)
    })
    if (stale) {
      return this.reject(input, 'stale')
    }
    const entries = Object.entries(p.overrides)
    if (entries.length > 200) {
      return this.reject(input, 'accounts')
    }
    if ([p.default_target, ...Object.values(p.overrides)].some((id) => id !== 'us' && !this.routes.has(id))) {
      return this.reject(input, 'unknown')
    }
    this.policyError = undefined
    const failed: string[] = []
    for (const n of this.nodes) {
      const cfg = p.nodes[n.id]!
      // In all mode, this list excludes the users explicitly routed elsewhere.
      const all = n.id === p.default_target
      const accounts = entries
        .filter(([, target]) => (all ? target !== n.id : target === n.id))
        .map(([id]) => id)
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
