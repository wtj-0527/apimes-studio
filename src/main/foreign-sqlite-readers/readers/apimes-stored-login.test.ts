import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { readApimesStoredLogin } from './apimes-stored-login'

// The tables OpenCode 2, Kilo and MiMo Code ship (read from their databases on a fresh install).
const SCHEMA = `
  CREATE TABLE credential (
    id text PRIMARY KEY, integration_id text, label text NOT NULL, value text NOT NULL,
    connector_id text, method_id text, active integer,
    time_created integer NOT NULL, time_updated integer NOT NULL
  );
  CREATE TABLE account (
    id text PRIMARY KEY, email text, url text, access_token text, refresh_token text,
    token_expiry integer, time_created integer, time_updated integer
  );
`

let root: string
let dbPath: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'apimes-stored-login-')))
  dbPath = join(root, 'kilo.db')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(sql: string): void {
  const db = new SyncDatabase(dbPath)
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}

it('finds no sign-in in a fresh database', () => {
  write(SCHEMA)
  expect(readApimesStoredLogin(dbPath)).toEqual({ status: 'missing' })
})

it('a /connect credential or a console account counts', () => {
  write(
    `${SCHEMA} INSERT INTO credential VALUES ('c1','anthropic','x','{"type":"key","key":"k"}',NULL,NULL,1,1,1);`
  )
  expect(readApimesStoredLogin(dbPath)).toEqual({ status: 'found' })
  rmSync(dbPath)
  write(`${SCHEMA} INSERT INTO account VALUES ('a1','e','u','tok',NULL,0,1,1);`)
  expect(readApimesStoredLogin(dbPath)).toEqual({ status: 'found' })
})

it('a database without these tables holds no sign-in', () => {
  write('CREATE TABLE session (id text);')
  expect(readApimesStoredLogin(dbPath)).toEqual({ status: 'missing' })
})
