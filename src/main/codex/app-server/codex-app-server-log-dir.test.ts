import {
  chmodSync,
  existsSync,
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
import { spawnCodexAppServerConnection } from './codex-app-server-connection'
import { removeCodexLogDir, sweepCodexLogDirs } from './codex-app-server-log-dir'

// Stands in for Codex: one log database, where its settings put it, that `stall` leaves mid-write.
const SERVER_SOURCE = `
const { DatabaseSync } = require('node:sqlite')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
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
db.exec('PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS logs (body TEXT)')
db.exec('PRAGMA busy_timeout = 0')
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

// The stand-in is an executable script, which only POSIX runs directly.
const posixIt = it.skipIf(process.platform === 'win32')
const LEFT_BY_CRASH = '11111111-1111-4111-8111-111111111111'

function codexHome() {
  const root = mkdtempSync(join(tmpdir(), 'codex-log-dir-'))
  const home = join(root, 'codex')
  const project = join(root, 'project')
  const logs = join(root, 'data', 'codex-logs')
  const packageDir = join(root, 'node_modules', '@openai', 'codex')
  const codex = join(packageDir, 'bin', 'codex.js')
  mkdirSync(home)
  mkdirSync(join(project, 'nested'), { recursive: true })
  mkdirSync(join(packageDir, 'bin'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), '{"name":"@openai/codex"}')
  writeFileSync(codex, `#!${process.execPath}\n${SERVER_SOURCE}`)
  chmodSync(codex, 0o755)
  installFakeAppEnvironment({ getPath: () => join(root, 'data') })
  vi.stubEnv('CODEX_SQLITE_HOME', '')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    removeTreeSync(root)
  })
  const open = async (
    codexVersion: string,
    command = codex,
    connect = spawnCodexAppServerConnection
  ) => {
    const connection = await connect({
      command,
      args: ['app-server'],
      cwd: join(project, 'nested'),
      env: { CODEX_HOME: home },
      codexVersion
    })
    onTestFinished(async () => {
      await connection.close()
    })
    return connection
  }
  const folder = (name: string, files: string[], age: 'old' | 'new' = 'old') => {
    const dir = join(logs, name)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    files.forEach((file) => writeFileSync(join(dir, file), ''))
    if (age === 'old') {
      makeOld(dir)
    }
    return dir
  }
  return { root, home, project, logs, codex, open, folder }
}

function makeOld(dir: string) {
  const at = new Date('2020-01-01T00:00:00Z')
  for (const path of [...readdirSync(dir).map((name) => join(dir, name)), dir]) {
    utimesSync(path, at, at)
  }
}

posixIt.each([
  ['0.163.0, which shares its database', '0.163.0', false],
  ['0.170.0', '0.170.0', true],
  ['0.180.0', '0.180.0', true]
])('while another server is stalled mid-write, Codex %s', async (_, version, saved) => {
  const { open } = codexHome()
  const [stalled, other] = await Promise.all([open(version), open(version)])
  // One still creating the shared table would wait out its timeout behind the stalled write, and exit.
  await Promise.all([stalled, other].map((server) => server.request('initialize')))

  await stalled.request('stall')

  expect(await other.request('save')).toMatchObject({ saved })
})

posixIt('gives two app instances starting servers at once separate folders', async () => {
  const { codex, open } = codexHome()
  vi.resetModules()
  const second = await import('./codex-app-server-connection')

  const servers = await Promise.all([
    open('0.180.0'),
    open('0.180.0', codex, second.spawnCodexAppServerConnection)
  ])
  const saved = await Promise.all(servers.map((server) => server.request('save')))

  expect(new Set(saved.map((result) => Object(result).dir)).size).toBe(2)
})

posixIt('leaves nothing behind when servers start and exit quickly', async () => {
  const { logs, open } = codexHome()

  const servers = await Promise.all([1, 2, 3, 4].map(() => open('0.180.0')))
  expect(readdirSync(logs)).toHaveLength(4)
  await Promise.all(servers.map((server) => server.close()))

  await vi.waitFor(() => expect(readdirSync(logs)).toEqual([]))
})

posixIt.each(['home', 'project'] as const)(
  'leaves the log location to the %s config that sets one',
  async (owner) => {
    const { home, project, open } = codexHome()
    const configDir = owner === 'home' ? home : join(project, '.codex')
    mkdirSync(configDir, { recursive: true })
    writeFileSync(join(configDir, 'config.toml'), 'log_dir = "/somewhere/else"\n')

    expect(await (await open('0.180.0')).request('save')).toMatchObject({ dir: home })
  }
)

posixIt('starts a wrapper that refuses extra arguments as before', async () => {
  const { root, home, codex, open } = codexHome()
  const wrapper = join(root, 'codex-wrapper', 'codex')
  mkdirSync(join(root, 'codex-wrapper'))
  writeFileSync(wrapper, `#!/bin/sh\n[ $# -eq 1 ] || exit 2\nexec "${codex}" "$@"\n`)
  chmodSync(wrapper, 0o755)

  expect(await (await open('0.180.0', wrapper)).request('save')).toMatchObject({ dir: home })
})

posixIt('starts as before when the log root is a link', async () => {
  const { root, home, logs, open } = codexHome()
  mkdirSync(join(root, 'elsewhere'))
  mkdirSync(join(root, 'data'))
  symlinkSync(join(root, 'elsewhere'), logs)

  expect(await (await open('0.180.0')).request('save')).toMatchObject({ dir: home })
  expect(readdirSync(join(root, 'elsewhere'))).toEqual([])
})

posixIt('removes only old leftovers that no running server uses', async () => {
  const { logs, open, folder } = codexHome()
  const { dir: running } = Object(await (await open('0.180.0')).request('save'))
  makeOld(running)
  folder(LEFT_BY_CRASH, ['logs_2.sqlite', 'logs_2.sqlite-wal', 'logs_2.sqlite-shm'])
  const recent = folder('22222222-2222-4222-8222-222222222222', ['logs_2.sqlite'], 'new')
  const mixed = folder('33333333-3333-4333-8333-333333333333', ['logs_2.sqlite', 'notes'])
  const notOurs = folder('personal', ['logs_2.sqlite'])

  await sweepCodexLogDirs()

  expect(
    readdirSync(logs)
      .map((name) => join(logs, name))
      .sort()
  ).toEqual([running, recent, mixed, notOurs].sort())
  expect(readdirSync(mixed).sort()).toEqual(['logs_2.sqlite', 'notes'])
})

it.each(['root', 'folder', 'file'] as const)(
  'never deletes through a linked %s',
  async (linked) => {
    const { root, logs } = codexHome()
    const elsewhere = join(root, 'elsewhere')
    const dir = join(elsewhere, LEFT_BY_CRASH)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, 'logs_2.sqlite'), 'keep')
    makeOld(dir)
    mkdirSync(linked === 'root' ? join(root, 'data') : logs, { recursive: true, mode: 0o700 })
    if (linked === 'root') {
      symlinkSync(elsewhere, logs, 'junction')
    } else if (linked === 'folder') {
      symlinkSync(dir, join(logs, LEFT_BY_CRASH), 'junction')
    } else {
      mkdirSync(join(logs, LEFT_BY_CRASH), { mode: 0o700 })
      symlinkSync(join(dir, 'logs_2.sqlite'), join(logs, LEFT_BY_CRASH, 'logs_2.sqlite'), 'file')
    }

    await sweepCodexLogDirs()
    await removeCodexLogDir(join(logs, LEFT_BY_CRASH))

    expect(existsSync(join(dir, 'logs_2.sqlite'))).toBe(true)
  }
)
