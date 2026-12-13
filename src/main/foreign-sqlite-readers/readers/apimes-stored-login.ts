// APIMes fork layer (docs/apimes/FORK.md): whether an OpenCode-family CLI (OpenCode, Kilo, MiMo Code) holds
// a sign-in in its own database. Their model listings succeed signed out, so the picker needs this to
// stay empty until the user signs in to the agent or to APIMes (src/main/apimes/apimes/apimes-own-sign-in.ts).
import { readOpenCodeDatabase } from '../../ai-vault/scanners/opencode/sqlite/session-scanner-opencode-sqlite-open'
import { tableExists } from '../../opencode-usage/schema-helpers'
import type { ApimesStoredLoginRead } from '../apimes-stored-login-result'

// /connect credentials, and the console sign-ins `<cli> auth login` writes (packages/core schema).
const CREDENTIAL_QUERY = 'SELECT 1 AS found FROM credential WHERE length(trim(value)) > 0 LIMIT 1'
const ACCOUNT_QUERY = (table: string) =>
  `SELECT 1 AS found FROM ${table} WHERE length(trim(coalesce(access_token, ''))) > 0 ` +
  "OR length(trim(coalesce(refresh_token, ''))) > 0 LIMIT 1"

/** Open only in a worker. */
export function readApimesStoredLogin(dbPath: string): ApimesStoredLoginRead {
  return readOpenCodeDatabase({
    dbPath,
    read: (db) => {
      const queries = [
        ...(tableExists(db, 'credential') ? [CREDENTIAL_QUERY] : []),
        ...['account', 'control_account']
          .filter((table) => tableExists(db, table))
          .map(ACCOUNT_QUERY)
      ]
      const found = queries.some((sql) => {
        const row: unknown = db.prepare(sql).get()
        return typeof row === 'object' && row !== null && 'found' in row && row.found === 1
      })
      return { status: found ? 'found' : 'missing' }
    }
  })
}
