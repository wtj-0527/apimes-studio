import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export function recordTotals(db: DatabaseSync, payload: string) {
  db.prepare(`INSERT INTO relay_totals(user_id,bytes,desktop_bytes)
    SELECT CAST(value->>'user_id' AS INTEGER),value->>'bytes',value->>'desktop_bytes'
    FROM json_each(?, '$.accounts')
    WHERE value->>'bytes'>0 OR value->>'desktop_bytes'>0
    ON CONFLICT(user_id) DO UPDATE SET
    bytes=bytes+excluded.bytes,desktop_bytes=desktop_bytes+excluded.desktop_bytes`).run(payload)
}

export function totalsDigest(db: DatabaseSync) {
  const hash = createHash('sha256')
  for (const row of db
    .prepare(`SELECT printf('%lld:%lld:%lld', user_id,bytes,desktop_bytes) AS line
    FROM relay_totals ORDER BY user_id`)
    .iterate()) {
    hash.update(`${row.line}\n`)
  }
  return hash.digest('hex')
}
