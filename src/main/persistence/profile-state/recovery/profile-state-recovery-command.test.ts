import type * as Fs from 'node:fs'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as durableFileWrite from '../../../filesystem/durable-file-write'
import {
  acquireProfileStateMaintenance,
  type ProfileStateMaintenance
} from '../access/profile-state-access'
import { writeProfileStateBackup } from '../backup/profile-state-backup-job'
import {
  createProfileStateDatabaseBackupId,
  profileStateDatabaseBackupPath
} from '../backup/profile-state-backup-path'
import { ensureProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import { openWritableProfileStateDatabase } from '../database/profile-state-database'
import { readProfileStateDomain } from '../documents/profile-state-domain-reader'
import { importProfileStateJson } from '../documents/profile-state-documents'
import { recordJsonRestore } from './cut-off-json-restore'
import { getProfileStateExports, rollbackProfileState } from './profile-state-recovery-command'

/** Runs before each change to the disk. */
const disk = vi.hoisted(() => ({ onChange: () => {} }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof Fs>()
  const watched =
    <Args extends unknown[], T>(change: (...args: Args) => T) =>
    (...args: Args): T => {
      disk.onChange()
      return change(...args)
    }
  return {
    ...fs,
    rmSync: watched(fs.rmSync),
    unlinkSync: watched(fs.unlinkSync),
    renameSync: watched(fs.renameSync),
    linkSync: watched(fs.linkSync),
    mkdirSync: watched(fs.mkdirSync),
    fsyncSync: watched(fs.fsyncSync)
  }
})

let root: string
let maintenance: ProfileStateMaintenance
let profile: ReturnType<typeof getProfileStateExports>

function openProfile() {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'apimes-recovery-')))
  writeFileSync(
    join(root, 'apimes-studio-profile-index.json'),
    JSON.stringify({ activeProfileId: 'pilot', profiles: [{ id: 'pilot' }] })
  )
  maintenance = acquireProfileStateMaintenance(root)
  profile = getProfileStateExports(root)
  mkdirSync(dirname(profile.databaseFile), { recursive: true })
}
function closeProfile() {
  disk.onChange = () => {}
  maintenance.release()
  rmSync(root, { recursive: true, force: true })
}
beforeEach(openProfile)
afterEach(closeProfile)

function save(state: object) {
  const { db } = openWritableProfileStateDatabase(profile.databaseFile, 'pilot')
  importProfileStateJson(db, JSON.stringify(state))
  db.close()
}
async function backUp(state: object) {
  save(state)
  const id = createProfileStateDatabaseBackupId()
  await writeProfileStateBackup({
    databasePath: profile.databaseFile,
    profileId: 'pilot',
    targetPath: profileStateDatabaseBackupPath(profile.databaseFile, id)
  })
  return id
}
function damageSettings() {
  const { db } = openWritableProfileStateDatabase(profile.databaseFile, 'pilot')
  db.exec("UPDATE profile_state_documents SET payload = '{' WHERE domain = 'settings'")
  db.close()
}
const saved = (domain: string) => readProfileStateDomain(profile.databaseFile, 'pilot', domain)
const OFF = { theme: 'dark', apimesSameAccountComputers: false }

// Whoever turned it off would otherwise have other computers let in again by a repair.
it('keeps other computers of the account out after damaged settings were repaired', async () => {
  save({ settings: OFF, ui: { sidebar: 1 } })
  damageSettings()
  rollbackProfileState(root, { kind: 'repair' }, maintenance)
  expect(saved('settings')).toEqual({ kind: 'value', value: { apimesSameAccountComputers: false } })
  expect(saved('ui')).toEqual({ kind: 'value', value: { sidebar: 1 } })

  await backUp({ settings: { theme: 'light' }, ui: {} })
  damageSettings()
  rollbackProfileState(root, { kind: 'repair' }, maintenance)
  expect(saved('settings')).toEqual({ kind: 'value', value: { ...OFF, theme: 'light' } })
})

it.each([
  ['were off', () => {}],
  ['are damaged', damageSettings],
  ['are gone with the whole file', () => writeFileSync(profile.databaseFile, 'not a database')]
])('keeps them out after an older backup came back while the settings %s', async (_name, harm) => {
  const backupId = await backUp({ settings: { theme: 'light' } })
  save({ settings: OFF })
  harm()
  const { revision } = rollbackProfileState(root, { kind: 'sqlite', backupId }, maintenance)
  expect(saved('settings')).toEqual({ kind: 'value', value: { ...OFF, theme: 'light' } })
  expect(revision).toBe(2)
})

it.each(['before', 'after'])(
  'never turns it on when a restore is cut off right %s the backup takes its place',
  async (moment) => {
    const backupId = await backUp({ settings: { theme: 'light' } })
    save({ settings: OFF })
    const rename = durableFileWrite.renameDurableSync
    const cut = vi.spyOn(durableFileWrite, 'renameDurableSync').mockImplementation((from, to) => {
      if (to !== profile.databaseFile || moment === 'after') {
        rename(from, to)
      }
      if (to === profile.databaseFile) {
        throw new Error('power loss')
      }
    })
    const restore = () => rollbackProfileState(root, { kind: 'sqlite', backupId }, maintenance)
    expect(restore).toThrow('power loss')
    const off = { kind: 'value', value: { ...OFF, theme: 'light' } }
    expect(saved('settings')).toEqual(
      moment === 'after' ? off : expect.objectContaining({ kind: 'unreadable' })
    )
    cut.mockRestore()
    restore()
    expect(saved('settings')).toEqual(off)
  }
)

it.each([1, 'on', null, {}])('takes a saved %j for off', async (apimesSameAccountComputers) => {
  const backupId = await backUp({ settings: { theme: 'light' } })
  save({ settings: { theme: 'dark', apimesSameAccountComputers } })
  rollbackProfileState(root, { kind: 'sqlite', backupId }, maintenance)
  expect(saved('settings')).toEqual({ kind: 'value', value: { ...OFF, theme: 'light' } })
})

it('leaves it on where the settings were readable and on', async () => {
  const backupId = await backUp({ settings: { theme: 'light' } })
  save({ settings: { theme: 'dark' } })
  rollbackProfileState(root, { kind: 'sqlite', backupId }, maintenance)
  expect(saved('settings')).toEqual({ kind: 'value', value: { theme: 'light' } })
})

it('keeps them out after damaged settings gave way to the older JSON copy', () => {
  save({ settings: OFF })
  damageSettings()
  writeFileSync(profile.dataFile, JSON.stringify({ settings: { theme: 'light' }, ui: {} }))
  rollbackProfileState(root, { kind: 'current-json' }, maintenance)
  expect(JSON.parse(readFileSync(profile.dataFile, 'utf8'))).toEqual({
    settings: { ...OFF, theme: 'light' },
    ui: {}
  })
})

// Every fourth cut each: all of them in one test outlast its time limit on Windows.
const CUTS_FROM = [0, 1, 2, 3]
it.each([
  ...CUTS_FROM.map((from) => ['on', from, { theme: 'dark' }, { theme: 'dark' }] as const),
  ...CUTS_FROM.map(
    (from) => ['damaged as a whole', from, [], { apimesSameAccountComputers: false }] as const
  )
])(
  'ends a restore of the latest JSON that was cut off anywhere when it is run again, %s before, cuts from %i',
  async (_name, from, settings, expected) => {
    await backUp({ settings: { theme: 'light' }, ui: {} })
    writeFileSync(`${profile.dataFile}.sqlite-export.1.json`, '{"settings":{"theme":"light"}}')
    save({ settings, ui: {} })
    const before = files()
    const restore = () => rollbackProfileState(root, { kind: 'latest-json' }, maintenance)
    let cuts = from
    for (let isCut = true; isCut; cuts += CUTS_FROM.length) {
      closeProfile()
      openProfile()
      for (const [name, hex] of Object.entries(before)) {
        writeFileSync(join(dirname(profile.databaseFile), name), hex, 'hex')
      }
      let left = cuts
      disk.onChange = () => {
        left -= 1
        if (left < 0) {
          throw new Error('power loss')
        }
      }
      let end: object | null = null
      try {
        end = restore()
      } catch {
        // Not every step it takes ends the command.
      }
      isCut = left < 0
      disk.onChange = () => {}
      expect([cuts, end ?? restore()]).toEqual([cuts, expect.objectContaining({ storage: 'json' })])
      const { exportPaths, backups } = getProfileStateExports(root)
      expect(
        readdirSync(dirname(profile.databaseFile)).filter((n) => n.endsWith('.restoring'))
      ).toEqual([])
      expect([JSON.parse(readFileSync(profile.dataFile, 'utf8')), exportPaths, backups]).toEqual([
        { settings: expected, ui: {} },
        [],
        []
      ])
      expect(existsSync(profile.databaseFile)).toBe(false)
    }
    expect(cuts).toBeGreaterThan(20)
  }
)

const files = () =>
  Object.fromEntries(
    readdirSync(dirname(profile.databaseFile), { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name }) => [name, readFileSync(join(dirname(profile.databaseFile), name), 'hex')])
  )
const latest = () => rollbackProfileState(root, { kind: 'latest-json' }, maintenance)
const RECORD = () => `${profile.databaseFile}.restoring`
/** A finished restore whose record is all that could not be removed. */
function restoredButForItsRecord() {
  save({ settings: { theme: 'light' }, ui: {} })
  latest()
  const json = readFileSync(profile.dataFile, 'utf8')
  recordJsonRestore(profile.databaseFile, 1, json)
}

// Both files are the same then too, from long ago, with other computers still let in.
it('takes no JSON kept from an earlier recovery for a restore that was cut off', async () => {
  await backUp({ settings: { theme: 'light' }, ui: {} })
  rollbackProfileState(root, { kind: 'current-sqlite' }, maintenance)
  expect(getProfileStateExports(root).exportPaths).toHaveLength(1)
  save({ settings: OFF, ui: {} })
  rmSync(profile.databaseFile)
  const before = files()
  expect(latest).toThrow('does not exist')
  expect(files()).toEqual(before)
})

it.each([
  ['cut short', () => writeFileSync(RECORD(), readFileSync(RECORD(), 'utf8').slice(0, 40))],
  ['empty', () => writeFileSync(RECORD(), '')],
  ['for other content', () => writeFileSync(profile.dataFile, '{"settings":{"theme":"dark"}}')],
  [
    'for an export that is not there',
    () => writeFileSync(`${profile.dataFile}.sqlite-export.7.json`, '{"settings":{}}')
  ],
  [
    'beside a backup',
    () =>
      writeFileSync(
        profileStateDatabaseBackupPath(profile.databaseFile, createProfileStateDatabaseBackupId()),
        ''
      )
  ]
])('goes on from no record that is %s', (_name, change) => {
  restoredButForItsRecord()
  expect(latest()).toMatchObject({ storage: 'json', revision: 1 })
  restoredButForItsRecord()
  change()
  const before = files()
  expect(latest).toThrow('does not exist')
  expect(files()).toEqual(before)
})

it.each([
  ['the profile was opened again', () => ensureProfileStateAuthorityMarker(profile.databaseFile)],
  [
    'another recovery was chosen',
    () => rollbackProfileState(root, { kind: 'current-json' }, maintenance)
  ]
])('forgets a restore that was given up on once %s', (_name, goOn) => {
  restoredButForItsRecord()
  expect(existsSync(RECORD())).toBe(true)
  goOn()
  expect(existsSync(RECORD())).toBe(false)
})

it('forgets it as soon as another recovery begins, even one that is cut off too', () => {
  restoredButForItsRecord()
  disk.onChange = () => {
    if (!existsSync(RECORD())) {
      throw new Error('power loss')
    }
  }
  expect(() => rollbackProfileState(root, { kind: 'current-json' }, maintenance)).toThrow(
    'power loss'
  )
  disk.onChange = () => {}
  const before = files()
  expect(latest).toThrow('does not exist')
  expect(files()).toEqual(before)
})

it('restores what the database holds now while it is still there, whatever the record says', () => {
  restoredButForItsRecord()
  const json = readFileSync(profile.dataFile, 'utf8')
  save({ settings: { theme: 'light' }, ui: {} })
  save({ settings: OFF, ui: {} })
  writeFileSync(`${profile.dataFile}.sqlite-export.1.json`, json)
  latest()
  expect(JSON.parse(readFileSync(profile.dataFile, 'utf8')).settings).toEqual(OFF)
})

it('opens a profile that has a folder where the record would be', () => {
  mkdirSync(join(RECORD(), 'kept'), { recursive: true })
  ensureProfileStateAuthorityMarker(profile.databaseFile)
  expect(existsSync(`${profile.databaseFile}.authority`)).toBe(true)
  expect(existsSync(join(RECORD(), 'kept'))).toBe(true)
})

it('changes nothing for a restore of the latest JSON while a folder is where its record goes', async () => {
  await backUp({ settings: OFF, ui: {} })
  mkdirSync(join(RECORD(), 'kept'), { recursive: true })
  const before = files()
  let changes = 0
  disk.onChange = () => {
    changes += 1
  }
  expect(latest).toThrow('A folder is in the way')
  expect([changes, files()]).toEqual([0, before])
})
