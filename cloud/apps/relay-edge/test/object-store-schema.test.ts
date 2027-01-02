import { expect, it } from 'vitest'
import { RelayCredentialStore } from '../../relay/src/credentials/credential-store'
import { ObjectSqliteDatabase } from '../src/object-database'
import { OBJECT_STORE_SCHEMA } from '../src/object-store-schema.generated'

it('stamps fresh objects, keeps pre-version ones, refuses objects newer than the code', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const { nodeObjectSql } = await import('./object-sqlite-fake')
  const { openSchema, OBJECT_SCHEMA_VERSION } = await import('../src/object-store')
  const version = (sql: ReturnType<typeof nodeObjectSql>) => sql.exec('SELECT schema_version AS v FROM edge_meta').toArray()[0]?.v
  const fresh = nodeObjectSql()
  openSchema(fresh)
  openSchema(fresh)
  expect(version(fresh)).toBe(OBJECT_SCHEMA_VERSION)
  expect(fresh.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'edge_assignment'").toArray()[0]?.n).toBe(1)
  // An object from before versioning: its rows survive.
  const legacy = nodeObjectSql(new DatabaseSync(':memory:'))
  for (const statement of OBJECT_STORE_SCHEMA) { legacy.exec(statement) }
  legacy.exec("CREATE TABLE edge_assignment (id INTEGER PRIMARY KEY CHECK (id = 1), user_id TEXT NOT NULL, relay_host_id TEXT NOT NULL, cell_id TEXT NOT NULL, assignment_epoch INTEGER NOT NULL, updated_at INTEGER NOT NULL)")
  legacy.exec("INSERT INTO edge_assignment VALUES (1, 'u', 'h', 'edge', 3, 1)")
  openSchema(legacy)
  expect(version(legacy)).toBe(OBJECT_SCHEMA_VERSION)
  expect(legacy.exec('SELECT assignment_epoch AS e FROM edge_assignment').toArray()[0]?.e).toBe(3)
  // An object the previous deploy stamped gains the added table, at a version that deploy still opens.
  const deployed = nodeObjectSql(new DatabaseSync(':memory:'))
  openSchema(deployed)
  deployed.exec('DROP TABLE relay_share_devices')
  openSchema(deployed)
  expect(deployed.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'relay_share_devices'").toArray()[0]?.n).toBe(1)
  expect(version(deployed)).toBe(1)
  // Written by newer code, then the deploy rolled back.
  fresh.exec('UPDATE edge_meta SET schema_version = ?', OBJECT_SCHEMA_VERSION + 1)
  expect(() => openSchema(fresh)).toThrow('edge_object_schema_newer')
})

it.each(['a new object', 'an object from before credential origins'])('%s cleans up, and keeps what it holds', async (kind) => {
  const { nodeObjectSql } = await import('./object-sqlite-fake')
  const { openSchema, OBJECT_SCHEMA_VERSION } = await import('../src/object-store')
  const sql = nodeObjectSql()
  if (kind !== 'a new object') {
    for (const statement of OBJECT_STORE_SCHEMA) { if (!statement.includes('relay_credential_origins')) { sql.exec(statement) } }
    sql.exec('CREATE TABLE edge_meta (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL)')
    sql.exec('INSERT INTO edge_meta VALUES (1, 1)')
    sql.exec("INSERT INTO relay_devices VALUES ('u', 'h', 'phone-1', 'hash', 1, 9999999999999, NULL, NULL, NULL, NULL, 1)")
  }
  openSchema(sql)
  const names = sql.exec("SELECT name FROM sqlite_master WHERE tbl_name = 'relay_credential_origins' AND sql IS NOT NULL ORDER BY name").toArray()
  expect(names.map((row) => row.name)).toEqual(['relay_credential_origins', 'relay_credential_origins_cell'])
  expect(sql.exec('SELECT schema_version AS v FROM edge_meta').toArray()).toEqual([{ v: OBJECT_SCHEMA_VERSION }])
  sql.exec("INSERT INTO relay_credential_origins VALUES ('gone', 'u', 'h', 'phone-0', 'device', 'edge', 1)")
  await new RelayCredentialStore(new ObjectSqliteDatabase(sql, (operation) => operation())).cleanup()
  expect(sql.exec('SELECT count(*) AS n FROM relay_credential_origins').toArray()).toEqual([{ n: 0 }])
  expect(sql.exec('SELECT count(*) AS n FROM relay_devices').toArray()).toEqual([{ n: kind === 'a new object' ? 0 : 1 }])
})
