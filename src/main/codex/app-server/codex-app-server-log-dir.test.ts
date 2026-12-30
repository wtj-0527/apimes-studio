import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { removeTreeSync } from '#shared/file-write/windows-transient-lock-removal'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { openCodexAppServerConnection } from './codex-app-server-connection'

// Stands in for Codex: one log database, where its settings put it, that `stall` leaves mid-write.
const SERVER_SOURCE = `
const { DatabaseSync } = require('node:sqlite')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
if (process.argv.includes('--version')) {
  console.log('codex-cli ' + process.env.STUB_VERSION)
  process.exit(0)
}
if (process.env.STUB_FIXED_ARGS && process.argv.length > 3) {
  console.error("error: unexpected argument '" + process.argv[3] + "' found")
  process.exit(2)
}
if (process.argv.includes('--help')) {
  console.log('Usage: codex app-server [OPTIONS] [COMMAND]')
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

function codexHome() {
  const root = mkdtempSync(join(tmpdir(), 'codex-log-dir-'))
  const home = join(root, 'codex')
  const project = join(root, 'project')
  const script = join(root, 'codex.cjs')
  mkdirSync(home)
  mkdirSync(join(project, 'nested'), { recursive: true })
  mkdirSync(join(root, 'data'))
  writeFileSync(script, SERVER_SOURCE)
  installFakeAppEnvironment({ getPath: () => join(root, 'data') })
  vi.stubEnv('CODEX_SQLITE_HOME', '')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    removeTreeSync(root)
  })
  const open = async (version: string, env: Record<string, string> = {}) => {
    const connection = await openCodexAppServerConnection({
      command: process.execPath,
      prefixArgs: [script],
      args: [script, 'app-server'],
      cwd: join(project, 'nested'),
      env: { CODEX_HOME: home, STUB_VERSION: version, ...env }
    })
    onTestFinished(async () => {
      await connection.close()
    })
    return connection
  }
  return { root, home, project, logs: join(root, 'data', 'codex-logs'), open }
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

it.each(['home', 'project'] as const)(
  'leaves the log location to the %s config that sets one',
  async (owner) => {
    const codex = codexHome()
    const folder = owner === 'home' ? codex.home : join(codex.project, '.codex')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'config.toml'), 'log_dir = "/somewhere/else"\n')

    expect(await (await codex.open('0.180.0')).request('save')).toMatchObject({ dir: codex.home })
  }
)

it('still starts a Codex too old to move its log, and a wrapper that refuses the option', async () => {
  const { home, open } = codexHome()

  const old = await open('0.163.0')
  expect(await old.request('save')).toMatchObject({ dir: home })

  const wrapper = await open('0.180.0', { STUB_FIXED_ARGS: '1' })
  expect(await wrapper.request('save')).toMatchObject({ dir: home })
})

it('never touches what a linked log folder points at', async () => {
  const { root, home, logs, open } = codexHome()
  const elsewhere = join(root, 'elsewhere')
  const names = Array.from({ length: 9 }, (_, index) => `personal-${index}`)
  const longAgo = new Date('2020-01-01T00:00:00Z')
  for (const name of names) {
    mkdirSync(join(elsewhere, name), { recursive: true })
    writeFileSync(join(elsewhere, name, 'notes'), 'keep')
    utimesSync(join(elsewhere, name), longAgo, longAgo)
  }
  symlinkSync(elsewhere, logs, 'junction')

  expect(await (await open('0.180.0')).request('save')).toMatchObject({ dir: home })

  expect(readdirSync(elsewhere).sort()).toEqual(names)
  expect(names.flatMap((name) => readdirSync(join(elsewhere, name)))).toEqual(
    names.map(() => 'notes')
  )
})

it('reuses only a finished server’s folder, and never grows past 16', async () => {
  const { logs, open } = codexHome()
  const exitedPid = 2 ** 30
  for (let index = 1; index <= 16; index += 1) {
    mkdirSync(join(logs, String(index)), { recursive: true, mode: 0o700 })
    writeFileSync(
      join(logs, String(index), 'owner.pid'),
      String(index === 11 ? exitedPid : process.pid)
    )
  }

  expect(await (await open('0.180.0')).request('save')).toMatchObject({ dir: join(logs, '11') })
  expect(await (await open('0.180.0')).request('save')).toMatchObject({ saved: true })

  expect(readdirSync(logs)).toHaveLength(16)
})
