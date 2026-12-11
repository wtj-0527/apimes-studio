import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELAY_SQLITE_FILE, relaySqlitePath } from './relay-sqlite-file.js'

describe('relay SQLite file', () => {
  it('is apimes-relay.sqlite in the data folder', () => {
    expect(relaySqlitePath('/data')).toBe(join('/data', RELAY_SQLITE_FILE))
    expect(RELAY_SQLITE_FILE).toBe('apimes-relay.sqlite')
  })
})
