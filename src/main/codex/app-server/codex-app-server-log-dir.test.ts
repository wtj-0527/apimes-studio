import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { removeTreeSync } from '#shared/file-write/windows-transient-lock-removal'
import { openCodexAppServerConnection } from './codex-app-server-connection'
import { recordCodexLogDirOwner } from './codex-app-server-log-dir'

// Stands in for Codex: one log database, where its settings put it, that `stall` leaves mid-write.
const SERVER_SOURCE = `
const { DatabaseSync } = require('node:sqlite')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
if (process.argv.includes('--version')) {
  console.log('codex-cli ' + process.env.STUB_VERSION)
  process.exit(0)
}
const flag = process.argv.indexOf('--log-dir')
const setting = process.argv.find((arg) => arg.startsWith('log_dir='))
const dir =
  flag !== -1
    ? process.argv[flag + 1]
    : setting
      ? JSON.parse(setting.slice('log_dir='.length))
      : process.env.CODEX_HOME
mkdirSync(dir, { recursive: true })
const db = new DatabaseSync(join(dir, 'logs_2.sqlite'))
db.exec('PRAGMA busy_timeout = 0; CREATE TABLE IF NOT EXISTS logs (body TEXT)')
const run = {
  initialize: () => ({ userAgent: 'stub' }),
  stall: () => (db.exec("BEGIN IMMEDIATE; INSERT INTO logs VALUES ('stalled')"), { dir }),
  save: () => {
    try {
      db.exec("INSERT INTO logs VALUES ('saved')")
      return { saved: true, dir }
    } catch (error) {
      return { saved: false, error: String(error), dir }
    }
  }
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (id !== undefined) console.log(JSON.stringify({ id, result: run[method]() }))
}).on('close', () => process.exit(0))
`

function codexHome(config = '') {
  const root = mkdtempSync(join(tmpdir(), 'codex-log-dir-'))
  const home = join(root, 'codex')
  const script = join(root, 'codex.cjs')
  mkdirSync(home)
  writeFileSync(script, SERVER_SOURCE)
  writeFileSync(join(home, 'config.toml'), config)
  vi.stubEnv('APIMES_STUDIO_USER_DATA_PATH', join(root, 'data'))
  vi.stubEnv('CODEX_SQLITE_HOME', '')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    removeTreeSync(root)
  })
  const open = async (version: string) => {
    const connection = await openCodexAppServerConnection({
      command: process.execPath,
      prefixArgs: [script],
      args: [script, 'app-server'],
      cwd: root,
      env: { CODEX_HOME: home, STUB_VERSION: version }
    })
    onTestFinished(async () => {
      await connection.close()
    })
    return connection
  }
  return { home, logs: join(root, 'data', 'codex-logs'), open }
}

it.each(['0.180.0', '0.170.0'])(
  'saves logs while another Codex %s server in the same home is stalled mid-write',
  async (version) => {
    const { open } = codexHome()
    const [stalled, other] = await Promise.all([open(version), open(version)])

    await stalled.request('stall')

    expect(await other.request('save')).toMatchObject({ saved: true })
  }
)

it('leaves the log location to the user’s own setting, and to a Codex too old to move it', async () => {
  const chosen = codexHome('log_dir = "/somewhere/else"\n')
  expect(await (await chosen.open('0.180.0')).request('save')).toMatchObject({ dir: chosen.home })

  const old = codexHome()
  expect(await (await old.open('0.163.0')).request('save')).toMatchObject({ dir: old.home })
})

it('trims finished log folders without touching a running server’s', async () => {
  const now = new Date('2026-06-01T00:00:00Z')
  const { logs, open } = codexHome()
  const exitedPid = 2 ** 30
  const age = (dir: string, hours: number) => {
    const at = new Date(now.getTime() - hours * 60 * 60 * 1000)
    for (const path of [...readdirSync(dir).map((name) => join(dir, name)), dir]) {
      utimesSync(path, at, at)
    }
  }
  const folder = (name: string, pid: number | null, hours: number) => {
    const dir = join(logs, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'logs_2.sqlite'), '')
    if (pid) {
      writeFileSync(join(dir, 'owner.pid'), String(pid))
    }
    age(dir, hours)
  }
  const { dir: running } = Object(await (await open('0.180.0')).request('save'))
  await vi.waitFor(() => expect(existsSync(join(running, 'owner.pid'))).toBe(true))
  vi.useFakeTimers({ toFake: ['Date'], now })
  onTestFinished(() => void vi.useRealTimers())
  age(running, 1000)
  folder('starting', null, 1)
  folder('abandoned', null, 1000)
  for (let hours = 1; hours <= 10; hours += 1) {
    folder(`finished-${hours}`, exitedPid, hours)
  }

  await recordCodexLogDirOwner(join(logs, 'new'), process.pid)

  const left = readdirSync(logs).map((name) => (name === basename(running) ? 'running' : name))
  expect(left.sort()).toEqual([
    'finished-1',
    'finished-2',
    'finished-3',
    'finished-4',
    'finished-5',
    'finished-6',
    'finished-7',
    'finished-8',
    'new',
    'running',
    'starting'
  ])
})
