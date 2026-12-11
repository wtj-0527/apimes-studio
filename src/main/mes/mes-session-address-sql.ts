// Mes fork layer (docs/mes/FORK.md): SQL that matches a session address by its prefix
// (orca-session-address-prefix.ts), so the stored spelling follows SESSION_ADDRESS_PREFIX.
import { SESSION_ADDRESS_PREFIX } from '../../shared/agent-session/identity/orca-session-address-prefix'

/** `from_handle` is a session address (the predicate of idx_messages_chat_request_pair; a query
 *  using that index must spell it the same). */
export const SESSION_ADDRESS_FROM_HANDLE_SQL = `substr(from_handle, 1, ${SESSION_ADDRESS_PREFIX.length}) = '${SESSION_ADDRESS_PREFIX}'`

type IndexLookup = {
  prepare(sql: string): { get(...params: unknown[]): unknown }
}

/** Drops idx_messages_chat_request_pair when an earlier build created it for the other spelling,
 *  so the CREATE after it builds the one the queries name (`INDEXED BY` fails on a mismatch). */
export function chatRequestPairIndexResetSql(db: IndexLookup): string {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
    .get('idx_messages_chat_request_pair')
  const sql = row !== null && typeof row === 'object' && 'sql' in row ? row.sql : undefined
  return typeof sql === 'string' && !sql.includes(`'${SESSION_ADDRESS_PREFIX}'`)
    ? 'DROP INDEX IF EXISTS idx_messages_chat_request_pair;'
    : ''
}
