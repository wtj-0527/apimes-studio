// One object for the whole edge (idFromName('all')) that asks APIMes, for every connected
// computer in one batched question, which account sessions have ended, and tells only the host
// objects concerned. Hosts sleep through it. Holds session ids, host ids and expiries only.
import { DurableObject } from 'cloudflare:workers'
import { CONTROL_CONTINUITY_LIMITS } from '../../../packages/relay-contract/src/control-continuity'
import { ENDED_SESSIONS_BATCH, ENDED_SESSIONS_CHECK_MS, askEndedSessions } from '../../relay/src/accounts/ended-sessions'
import type { EdgeClaims, Env } from './env'
import { PERSISTED_JWKS_MAX_STALE_MS } from './jwks-persist'
import { metric } from './metrics'

const WATCHED_DDL = `CREATE TABLE IF NOT EXISTS watched (
  session_id TEXT NOT NULL,
  relay_host_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, relay_host_id)
)`

export const SESSION_WATCH_RETRY_MS = 5_000
// A host object's registration the watch object has not acknowledged yet.
export const SESSION_WATCH_PENDING_KEY = 'sessionWatchPending'
export type SessionWatchPending = { sessionId: string; expiresAt: number; retryAt: number }
export const ENDED_SESSIONS_KEY = 'endedSessions'

/** The watch object, when this deploy has the binding and APIMes' URL and secret; else nothing changes. */
export function sessionWatch(env: Env): DurableObjectStub<SessionWatch> | null {
  if (!env.SESSION_WATCH || !env.RELAY_REPORT_URL || !env.RELAY_REPORT_SECRET) { return null }
  return env.SESSION_WATCH.get(env.SESSION_WATCH.idFromName('all'))
}

/** The longest a control can run on this token, a keys outage included (host-relay-base.ts). */
export function longestUse(claims: EdgeClaims): number {
  return claims.exp + CONTROL_CONTINUITY_LIMITS.expiredAuthExistingSpliceGraceMs + PERSISTED_JWKS_MAX_STALE_MS
}

export class SessionWatch extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(WATCHED_DDL)
  }

  async watch(sessionId: string, relayHostId: string, expiresAt: number): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO watched (session_id, relay_host_id, expires_at) VALUES (?, ?, ?)
       ON CONFLICT (session_id, relay_host_id) DO UPDATE SET expires_at = MAX(expires_at, excluded.expires_at)`,
      sessionId,
      relayHostId,
      expiresAt
    )
    if ((await this.ctx.storage.getAlarm()) === null) { await this.ctx.storage.setAlarm(Date.now() + ENDED_SESSIONS_CHECK_MS) }
  }

  async alarm(): Promise<void> {
    const startedAt = Date.now()
    this.ctx.storage.sql.exec(`DELETE FROM watched WHERE expires_at <= ?`, startedAt)
    const ids = this.ctx.storage.sql.exec(`SELECT DISTINCT session_id FROM watched`).toArray().map((row) => String(row.session_id))
    if (ids.length === 0) { return }
    // Before the work, so nothing that fails below stops the rounds.
    await this.ctx.storage.setAlarm(startedAt + ENDED_SESSIONS_CHECK_MS)
    const api = { url: this.env.RELAY_REPORT_URL ?? '', secret: this.env.RELAY_REPORT_SECRET ?? '' }
    let failed = false
    for (let i = 0; i < ids.length; i += ENDED_SESSIONS_BATCH) {
      try {
        for (const id of await askEndedSessions(api, ids.slice(i, i + ENDED_SESSIONS_BATCH))) { await this.end(id) }
      } catch {
        // No answer ends nothing; the next round asks again.
        failed = true
      }
    }
    metric(this.env, 'session_check', ids.length, failed ? 'failed' : 'ok')
  }

  private async end(sessionId: string): Promise<void> {
    const rows = this.ctx.storage.sql.exec(`SELECT relay_host_id, expires_at FROM watched WHERE session_id = ?`, sessionId).toArray()
    await Promise.all(rows.map(async (row) => {
      const relayHostId = String(row.relay_host_id)
      try {
        await this.env.HOST_RELAY.get(this.env.HOST_RELAY.idFromName(relayHostId)).sessionEnded(sessionId, Number(row.expires_at))
        this.ctx.storage.sql.exec(`DELETE FROM watched WHERE session_id = ? AND relay_host_id = ?`, sessionId, relayHostId)
      } catch {
        // Kept: told again next round.
      }
    }))
  }
}
