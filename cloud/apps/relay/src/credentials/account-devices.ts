import type { RelayDatabase, SqlRow } from '../database/database.js'
import type { InstallInput, RelayIdentity } from './credential-store.js'
import { optionalNumber, string } from './relay-row-values.js'
import { RelayStoreError } from './relay-store-error.js'

// APIMes Studio subscription: the paired-phone limit, and the relay hosts free of it.
// maxShareDevices: the separate limit of devices declared as reaching a shared bot.
export type PairedPhoneLimit = {
  max: number
  exemptHosts?: ReadonlySet<string>
  maxShareDevices?: number
}

export const RELAY_DEFAULT_MAX_SHARE_DEVICES_PER_ACCOUNT = 50
const UNUSED_SHARE_DECLARATION_MS = 24 * 60 * 60 * 1000
const IS_SHARE_DEVICE = `EXISTS (SELECT 1 FROM relay_share_devices s
  WHERE s.user_id = relay_devices.user_id AND s.relay_host_id = relay_devices.relay_host_id
    AND s.relay_device_id = relay_devices.relay_device_id)`

type Audit = (
  transaction: RelayDatabase,
  event: RelayIdentity & { type: string; relayDeviceId: string; detail: Record<string, unknown> }
) => Promise<void>

/** Which devices an account may hold: its own paired phones, and those reaching a shared bot. */
export class AccountDevices {
  // Read at each install, so APIMes' latest answer applies at once; null = no limit.
  limit: (() => number | PairedPhoneLimit) | null = null

  private stored = false

  constructor(private readonly audit: Audit) {}

  // Directors create the table, and a cell may run this before its director does. Until then no
  // device is shared, and pairing works as it did.
  async hasShareTable(database: Pick<RelayDatabase, 'query' | 'dialect'>): Promise<boolean> {
    if (!this.stored) {
      const rows = await database.query(
        database.dialect === 'postgres'
          ? `SELECT 1 AS found WHERE to_regclass('relay_share_devices') IS NOT NULL`
          : `SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'relay_share_devices'`
      )
      this.stored = rows.length > 0
    }
    return this.stored
  }

  /** Room for this device under its own limit, before its credential is installed. */
  async admit(
    transaction: RelayDatabase,
    input: InstallInput,
    current: SqlRow | undefined,
    now: number
  ): Promise<void> {
    if (await this.isShared(transaction, input, input.relayDeviceId)) {
      // One teammate's phone may reach several shared bots here, so it never replaces another row.
      await this.assertShareDeviceRoom(transaction, input, input.relayDeviceId, now)
      return
    }
    await this.replaceSamePhone(transaction, input, current, now)
    await this.assertPairedPhoneRoom(transaction, input, current, now)
    await this.rememberPhoneAppKey(transaction, input, now)
  }

  // A phone new to this account (or revoked before) may take a relay credential only while the
  // account holds fewer live paired phones than the limit. Live = not revoked, and its current or
  // grace credential not yet expired (a phone unused for the resume TTL stops counting). Phones
  // already paired keep renewing when the limit is lowered.
  private async assertPairedPhoneRoom(
    transaction: RelayDatabase,
    input: InstallInput,
    current: SqlRow | undefined,
    now: number
  ): Promise<void> {
    const answer = this.limit?.()
    const { max: limit, exemptHosts = new Set<string>() } =
      typeof answer === 'number' ? { max: answer } : (answer ?? { max: undefined })
    if (limit === undefined || !(limit >= 1)) {
      return
    }
    if (current && optionalNumber(current, 'revoked_at') === undefined) {
      return
    }
    // The review desktop pairs every reviewer's phone; its phones never count against the account.
    if (exemptHosts.has(input.relayHostId)) {
      return
    }
    const exempt = [...exemptHosts]
    const shares = await this.hasShareTable(transaction)
    const rows = await transaction.query(
      `SELECT COUNT(*) AS live FROM relay_devices
       WHERE user_id = ? AND revoked_at IS NULL
         AND (current_expires_at > ? OR grace_expires_at > ?)
         AND NOT (relay_host_id = ? AND relay_device_id = ?)
         ${shares ? `AND NOT ${IS_SHARE_DEVICE}` : ''}
         ${exempt.length > 0 ? `AND relay_host_id NOT IN (${exempt.map(() => '?').join(', ')})` : ''}`,
      [input.userId, now, now, input.relayHostId, input.relayDeviceId, ...exempt]
    )
    if (Number(rows[0]?.live ?? 0) >= limit) {
      throw new RelayStoreError('paired_phone_limit')
    }
  }

  async isShared(
    database: Pick<RelayDatabase, 'query' | 'dialect'>,
    identity: RelayIdentity,
    relayDeviceId: string
  ): Promise<boolean> {
    if (!(await this.hasShareTable(database))) {
      return false
    }
    const rows = await database.query(
      `SELECT 1 AS found FROM relay_share_devices
       WHERE user_id = ? AND relay_host_id = ? AND relay_device_id = ?`,
      [identity.userId, identity.relayHostId, relayDeviceId]
    )
    return rows.length > 0
  }

  // The owner's desktop says this device reaches a shared bot. A phone already paired never becomes
  // one: that would free its place and skip the official-app check.
  async declareShared(
    transaction: RelayDatabase,
    identity: RelayIdentity,
    relayDeviceId: string,
    now: number
  ): Promise<void> {
    if (!(await this.hasShareTable(transaction))) {
      throw new RelayStoreError('share_devices_unavailable')
    }
    const { userId, relayHostId } = identity
    const live = await transaction.query(
      `SELECT 1 AS found FROM relay_devices
       WHERE user_id = ? AND relay_host_id = ? AND relay_device_id = ? AND revoked_at IS NULL
         AND (current_expires_at > ? OR grace_expires_at > ?)`,
      [userId, relayHostId, relayDeviceId, now, now]
    )
    if (live.length > 0) {
      if (await this.isShared(transaction, identity, relayDeviceId)) {
        return
      }
      throw new RelayStoreError('device_already_paired')
    }
    await transaction.query(
      `DELETE FROM relay_share_devices WHERE user_id = ? AND relay_host_id = ? AND declared_at <= ?
         AND NOT EXISTS (SELECT 1 FROM relay_devices d
           WHERE d.user_id = relay_share_devices.user_id
             AND d.relay_host_id = relay_share_devices.relay_host_id
             AND d.relay_device_id = relay_share_devices.relay_device_id
             AND d.revoked_at IS NULL AND (d.current_expires_at > ? OR d.grace_expires_at > ?))`,
      [userId, relayHostId, now - UNUSED_SHARE_DECLARATION_MS, now, now]
    )
    await this.assertShareDeviceRoom(transaction, identity, relayDeviceId, now)
    await transaction.query(
      `INSERT INTO relay_share_devices (user_id, relay_host_id, relay_device_id, declared_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, relay_host_id, relay_device_id) DO UPDATE SET
         declared_at = excluded.declared_at`,
      [userId, relayHostId, relayDeviceId, now]
    )
  }

  private async assertShareDeviceRoom(
    transaction: Pick<RelayDatabase, 'query'>,
    identity: RelayIdentity,
    relayDeviceId: string,
    now: number
  ): Promise<void> {
    const answer = this.limit?.()
    const limit =
      (typeof answer === 'object' ? answer.maxShareDevices : undefined) ??
      RELAY_DEFAULT_MAX_SHARE_DEVICES_PER_ACCOUNT
    const rows = await transaction.query(
      `SELECT COUNT(*) AS live FROM relay_devices
       WHERE user_id = ? AND revoked_at IS NULL
         AND (current_expires_at > ? OR grace_expires_at > ?)
         AND NOT (relay_host_id = ? AND relay_device_id = ?)
         AND ${IS_SHARE_DEVICE}`,
      [identity.userId, now, now, identity.relayHostId, relayDeviceId]
    )
    if (Number(rows[0]?.live ?? 0) >= limit) {
      throw new RelayStoreError('share_device_limit')
    }
  }

  // A phone pairing this desktop again (a retry after a pairing the phone gave up on, or a new
  // pairing that replaces an old one) is the same phone: revoke its earlier pairings with this
  // desktop before the limit counts them. The phone is known by its install id or app-token subject.
  private async replaceSamePhone(
    transaction: RelayDatabase,
    input: InstallInput,
    current: SqlRow | undefined,
    now: number
  ): Promise<void> {
    if (!input.appKey || (current && optionalNumber(current, 'revoked_at') === undefined)) {
      return
    }
    const shares = await this.hasShareTable(transaction)
    const earlier = await transaction.query(
      `SELECT k.relay_device_id AS relay_device_id FROM relay_phone_app_keys k
       JOIN relay_devices d ON d.user_id = k.user_id AND d.relay_host_id = k.relay_host_id
         AND d.relay_device_id = k.relay_device_id
       WHERE k.user_id = ? AND k.relay_host_id = ? AND k.app_key = ?
         AND k.relay_device_id <> ? AND d.revoked_at IS NULL
         ${
           shares
             ? `AND NOT EXISTS (SELECT 1 FROM relay_share_devices s WHERE s.user_id = k.user_id
           AND s.relay_host_id = k.relay_host_id AND s.relay_device_id = k.relay_device_id)`
             : ''
         }`,
      [input.userId, input.relayHostId, input.appKey, input.relayDeviceId]
    )
    for (const row of earlier) {
      const relayDeviceId = string(row, 'relay_device_id')
      await transaction.query(
        `UPDATE relay_devices SET revoked_at = ?, updated_at = ?
         WHERE user_id = ? AND relay_host_id = ? AND relay_device_id = ?`,
        [now, now, input.userId, input.relayHostId, relayDeviceId]
      )
      await this.audit(transaction, {
        type: 'device-revoked',
        userId: input.userId,
        relayHostId: input.relayHostId,
        relayDeviceId,
        detail: { replacedBy: input.relayDeviceId }
      })
    }
  }

  private async rememberPhoneAppKey(
    transaction: RelayDatabase,
    input: InstallInput,
    now: number
  ): Promise<void> {
    if (!input.appKey) {
      return
    }
    await transaction.query(
      `INSERT INTO relay_phone_app_keys (user_id, relay_host_id, relay_device_id, app_key, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, relay_host_id, relay_device_id) DO UPDATE SET
         app_key = excluded.app_key, updated_at = excluded.updated_at`,
      [input.userId, input.relayHostId, input.relayDeviceId, input.appKey, now]
    )
  }

  async forgetShared(
    transaction: Pick<RelayDatabase, 'query' | 'dialect'>,
    identity: RelayIdentity,
    relayDeviceId: string
  ): Promise<void> {
    if (!(await this.hasShareTable(transaction))) {
      return
    }
    await transaction.query(
      `DELETE FROM relay_share_devices
       WHERE user_id = ? AND relay_host_id = ? AND relay_device_id = ?`,
      [identity.userId, identity.relayHostId, relayDeviceId]
    )
  }
}
