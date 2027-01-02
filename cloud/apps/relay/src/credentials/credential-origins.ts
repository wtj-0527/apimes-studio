import {z} from 'zod'
import type { RelayDatabase, SqlRow } from '../database/database.js'
import { number, string } from './relay-row-values.js'
import { RelayStoreError } from './relay-store-error.js'

type Device = { userId: string; relayHostId: string; relayDeviceId: string }
export type RevokedByOrigin = {
  new_devices: number
  devices: number
  invites: number
  /** Whose phones may still be connected with what just ended. */
  hosts: { userId: string; relayHostId: string }[]
}

const REVOKE_BATCH = 200

/** Gone with the credential it names. Waits a day, so it never races an install. */
export const ORPHANED_ORIGIN = `created_at <= ?
  AND NOT EXISTS (SELECT 1 FROM relay_devices d
    WHERE d.user_id = relay_credential_origins.user_id
      AND d.relay_host_id = relay_credential_origins.relay_host_id
      AND d.relay_device_id = relay_credential_origins.relay_device_id
      AND (d.current_hash = relay_credential_origins.token_hash
        OR d.grace_hash = relay_credential_origins.token_hash))
  AND NOT EXISTS (SELECT 1 FROM relay_invites i
    WHERE i.token_hash = relay_credential_origins.token_hash)`

/** Directors create the table, and a cell may run this before its director does. */
export class OriginTable {
  constructor(private readonly primary?:string){}
  private stored = false
  private warned = false

  async exists(database: Pick<RelayDatabase, 'query' | 'dialect'>): Promise<boolean> {
    if (!this.stored) {
      const rows = await database.query(
        database.dialect === 'postgres'
          ? `SELECT 1 AS found WHERE to_regclass('relay_credential_origins') IS NOT NULL`
          : `SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'relay_credential_origins'`
      )
      this.stored = rows.length > 0
      if (!this.stored && !this.warned) {
        this.warned = true
        console.warn(JSON.stringify({ event: 'apimes_relay_origins_table_missing', action: 'upgrade_director' }))
      }
    }
    return this.stored
  }

  /** Without the table the credential still works, and its origin is unknown. */
  async record(
    transaction: RelayDatabase,
    origin: Device & { tokenHash: string; kind: 'device' | 'invite'; cellId: string },
    now: number
  ): Promise<void> {
    if (!(await this.exists(transaction))) {
      if(this.primary){ throw new RelayStoreError('credential_origins_unavailable') }
      return
    }
    const { tokenHash, userId, relayHostId, relayDeviceId, kind, cellId } = origin
    const recorded = await transaction.query(
      `INSERT INTO relay_credential_origins
       (token_hash, user_id, relay_host_id, relay_device_id, kind, cell_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (token_hash) DO UPDATE SET
         cell_id = CASE WHEN ${this.primary ? 'relay_credential_origins.cell_id = ?' : "excluded.cell_id = 'hk'"} THEN excluded.cell_id ELSE relay_credential_origins.cell_id END
       WHERE relay_credential_origins.user_id = excluded.user_id
         AND relay_credential_origins.relay_host_id = excluded.relay_host_id
         AND relay_credential_origins.relay_device_id = excluded.relay_device_id
         AND relay_credential_origins.kind = excluded.kind
         ${this.primary ? 'AND (relay_credential_origins.cell_id = excluded.cell_id OR relay_credential_origins.cell_id = ? OR excluded.cell_id = ?)' : ''}
       RETURNING token_hash`,
      [tokenHash, userId, relayHostId, relayDeviceId, kind, cellId, now,...(this.primary?[this.primary,this.primary,this.primary]:[])]
    )
    if (!recorded.length) {
      throw new RelayStoreError('credential_origin_conflict')
    }
  }
}

const installedBy = (owner: string, column: string) => `EXISTS (SELECT 1 FROM relay_credential_origins o
  WHERE o.token_hash = ${owner}.${column} AND o.cell_id = ? AND o.kind = ?
    AND o.user_id = ${owner}.user_id AND o.relay_host_id = ${owner}.relay_host_id
    AND o.relay_device_id = ${owner}.relay_device_id)`

/**
 * Ends every credential and invite this relay put here. Those of unknown origin stay: they predate the
 * records, and ending them would cut off phones that never used it.
 */
export async function revokeByOrigin(
  table: OriginTable,
  database: RelayDatabase,
  cellId: string,
  now: () => number,
  revoked: (transaction: RelayDatabase, device: Device) => Promise<void>,
  revision?: number
): Promise<RevokedByOrigin> {
  if (!(await table.exists(database))) {
    throw new RelayStoreError('credential_origins_unavailable')
  }
  const hosts = new Map<string, RevokedByOrigin['hosts'][number]>()
  const affected = (row: SqlRow) => {
    const host = { userId: string(row, 'user_id'), relayHostId: string(row, 'relay_host_id') }
    hosts.set(`${host.userId}\0${host.relayHostId}`, host)
    return host
  }
  return database.transaction(async (transaction) => {
    let newlyRevoked = 0
    for (;;) {
      const at = now()
      const rows = await transaction.query(
        `UPDATE relay_devices SET revoked_at = ?, updated_at = ?
         WHERE (user_id, relay_host_id, relay_device_id) IN (
           SELECT d.user_id, d.relay_host_id, d.relay_device_id FROM relay_devices d
           WHERE d.revoked_at IS NULL AND ${installedBy('d', 'current_hash')}
           ORDER BY d.user_id, d.relay_host_id, d.relay_device_id LIMIT ${REVOKE_BATCH})
         RETURNING user_id, relay_host_id, relay_device_id`,
        [at, at, cellId, 'device']
      )
      for (const row of rows) {
        await revoked(transaction, {
          ...affected(row),
          relayDeviceId: string(row, 'relay_device_id')
        })
      }
      newlyRevoked += rows.length
      if (rows.length < REVOKE_BATCH) {
        break
      }
    }
    const at = now()
    // Expire the old credential but retain its identity for disconnect retries.
    const graces = await transaction.query(
      `UPDATE relay_devices SET grace_expires_at = 0,
       updated_at = ? WHERE grace_hash IS NOT NULL AND ${installedBy('relay_devices', 'grace_hash')}
       RETURNING user_id, relay_host_id`,
      [at, cellId, 'device']
    )
    graces.forEach(affected)
    await transaction.query(
      `UPDATE relay_invites SET state = ?, reservation_id = NULL, reservation_expires_at = NULL,
       updated_at = ? WHERE state IN (?, ?, ?) AND ${installedBy('relay_invites', 'token_hash')}`,
      ['invalidated', at, 'available', 'reserved', 'cooldown', cellId, 'invite']
    )
    // A previous commit may have succeeded without its reply reaching the scheduler.
    const devices = await transaction.query(
      `SELECT d.user_id, d.relay_host_id FROM relay_devices d
       WHERE d.revoked_at IS NOT NULL AND ${installedBy('d', 'current_hash')}`,
      [cellId, 'device']
    )
    devices.forEach(affected)
    const [invites] = await transaction.query(
      `SELECT COUNT(*) AS total FROM relay_invites i
       WHERE i.state = 'invalidated' AND ${installedBy('i', 'token_hash')}`,
      [cellId, 'invite']
    )
    // Keep the original count with the commit, even if its reply never arrives.
    if (revision !== undefined) {
      const id = `relay-revocation:${cellId}:${revision}`
      const [record] = await transaction.query(
        `INSERT INTO relay_audit_events (id, at, type, detail_json)
         VALUES (?, ?, 'forwarder-revoked', ?)
         ON CONFLICT (id) DO UPDATE SET id = excluded.id RETURNING detail_json`,
        [id, at, JSON.stringify({ newlyRevoked, hosts:[...hosts.values()] })]
      )
      const stored=z.object({
        newlyRevoked:z.number().int().nonnegative(),
        hosts:z.array(z.object({userId:z.string(),relayHostId:z.string()})).optional()
      }).parse(JSON.parse(string(record!, 'detail_json')))
      newlyRevoked=stored.newlyRevoked
      for(const host of stored.hosts??[]) { hosts.set(`${host.userId}\0${host.relayHostId}`,host) }
    }
    return {
      devices: devices.length, new_devices: newlyRevoked,
      invites: number(invites!, 'total'), hosts: [...hosts.values()]
    }
  })
}
