import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELAY_SQLITE_FILE, relaySqlitePath } from './relay-sqlite-file.js'

describe('relay SQLite file', () => {
  it('moves a database left under the old name, with its WAL files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apimes-relay-sqlite-'))
    writeFileSync(join(dir, 'orca-relay.sqlite'), 'db')
    writeFileSync(join(dir, 'orca-relay.sqlite-wal'), 'wal')
    const path = relaySqlitePath(dir)
    expect(path).toBe(join(dir, RELAY_SQLITE_FILE))
    expect(readFileSync(path, 'utf8')).toBe('db')
    expect(readFileSync(`${path}-wal`, 'utf8')).toBe('wal')
    expect(existsSync(join(dir, 'orca-relay.sqlite'))).toBe(false)
  })

  it('keeps the new file when both exist and starts fresh when neither does', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apimes-relay-sqlite-'))
    writeFileSync(join(dir, RELAY_SQLITE_FILE), 'new')
    writeFileSync(join(dir, 'orca-relay.sqlite'), 'old')
    expect(readFileSync(relaySqlitePath(dir), 'utf8')).toBe('new')
    expect(existsSync(join(dir, 'orca-relay.sqlite'))).toBe(true)

    const empty = mkdtempSync(join(tmpdir(), 'apimes-relay-sqlite-'))
    expect(existsSync(relaySqlitePath(empty))).toBe(false)
  })
})
