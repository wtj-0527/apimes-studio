import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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
import { openWritableProfileStateDatabase } from '../database/profile-state-database'
import { readProfileStateDomain } from '../documents/profile-state-domain-reader'
import { importProfileStateJson } from '../documents/profile-state-documents'
import { getProfileStateExports, rollbackProfileState } from './profile-state-recovery-command'

let root: string
let maintenance: ProfileStateMaintenance
let profile: ReturnType<typeof getProfileStateExports>

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'apimes-recovery-')))
  writeFileSync(
    join(root, 'apimes-studio-profile-index.json'),
    JSON.stringify({ activeProfileId: 'pilot', profiles: [{ id: 'pilot' }] })
  )
  maintenance = acquireProfileStateMaintenance(root)
  profile = getProfileStateExports(root)
  mkdirSync(dirname(profile.databaseFile), { recursive: true })
})
afterEach(() => {
  maintenance.release()
  rmSync(root, { recursive: true, force: true })
})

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
