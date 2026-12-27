import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  closeTestStores,
  createStore,
  makeRepo,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'
import { profileStateDatabaseFile } from '../../shared/orca-profiles/profile-state-storage-paths'
import { openProfileStateDatabaseReadOnly } from './profile-state/database/profile-state-database'
import { readProfileStateSnapshot } from './profile-state/documents/profile-state-documents'
import { ProfileStateSqliteAuthority } from './profile-state/profile-state-sqlite-authority'
import { initializeNewOrcaProfileState } from '../orca-profiles/storage/new-profile-state'
import {
  getOrcaProfileDataFile,
  getOrcaProfileStateDatabaseFile
} from '../orca-profiles/profile-storage-paths'
import {
  createLocalOrcaProfile,
  ensureActiveOrcaProfile
} from '../apimes-profiles/profile-index-store'
import { transferOrcaProfileProject } from '../orca-profiles/project-transfer/profile-project-transfer'
import { Store } from './loading-store/store'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('the Agents list read filter default', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-default-cohorts-'))
    installFakeAppEnvironment({ getPath: () => testState.dir })
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  const legacyProfile = (settings: Record<string, unknown>) => ({
    schemaVersion: 1,
    repos: [],
    worktreeMeta: {},
    settings,
    ui: {},
    githubCache: { pr: {}, issue: {} },
    workspaceSession: {}
  })

  it('migrates legacy All and Unread profiles to unread once, preserves later explicit All across reloads, and leaves unrelated status filter intact', async () => {
    const readRevision = () => {
      const { db } = openProfileStateDatabaseReadOnly(
        profileStateDatabaseFile(testState.dir),
        'persistence-test'
      )
      try {
        return readProfileStateSnapshot(db).revision
      } finally {
        db.close()
      }
    }

    for (const initialFilter of ['all', 'unread'] as const) {
      // Build a fully normalized profile first so only _agentsReadFilterDefaultedToUnread is absent.
      const baseline = createStore()
      baseline.updateUI({ activityInboxStatusFilter: 'attention' })
      await baseline.flushAsync()
      await closeTestStores()

      const normalized = readPersistedState()
      const { _agentsReadFilterDefaultedToUnread: _omitted, ...uiWithoutStamp } = normalized.ui
      void _omitted
      writeDataFile({
        ...normalized,
        ui: {
          ...uiWithoutStamp,
          agentsReadFilter: initialFilter
        }
      })
      const revisionBeforeMigration = readRevision()

      const firstLoad = createStore()
      expect(firstLoad.getUI().agentsReadFilter).toBe('unread')
      expect(firstLoad.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
      expect(firstLoad.getUI().activityInboxStatusFilter).toBe('attention')
      await firstLoad.flushAsync()
      await closeTestStores()

      // Missing _agentsReadFilterDefaultedToUnread alone triggers one coalesced save even for initialFilter='unread'.
      const revisionAfterMigration = readRevision()
      expect(revisionAfterMigration).toBeGreaterThan(revisionBeforeMigration)
      expect(readPersistedState().ui).toMatchObject({
        agentsReadFilter: 'unread',
        _agentsReadFilterDefaultedToUnread: true,
        activityInboxStatusFilter: 'attention'
      })

      // A clean reload after migration does not rewrite the profile again.
      const steadyReload = createStore()
      expect(steadyReload.getUI().agentsReadFilter).toBe('unread')
      expect(steadyReload.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
      await steadyReload.flushAsync()
      await closeTestStores()
      expect(readRevision()).toBe(revisionAfterMigration)

      const chooseAll = createStore()
      chooseAll.updateUI({ agentsReadFilter: 'all' })
      await chooseAll.flushAsync()
      await closeTestStores()
      const revisionAfterExplicitAll = readRevision()
      expect(revisionAfterExplicitAll).toBeGreaterThan(revisionAfterMigration)

      const reloadOne = createStore()
      expect(reloadOne.getUI().agentsReadFilter).toBe('all')
      expect(reloadOne.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
      expect(reloadOne.getUI().activityInboxStatusFilter).toBe('attention')
      await reloadOne.flushAsync()
      await closeTestStores()
      expect(readRevision()).toBe(revisionAfterExplicitAll)

      const reloadTwo = createStore()
      expect(reloadTwo.getUI().agentsReadFilter).toBe('all')
      expect(reloadTwo.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
      expect(reloadTwo.getUI().activityInboxStatusFilter).toBe('attention')
      await reloadTwo.flushAsync()
      await closeTestStores()
      expect(readRevision()).toBe(revisionAfterExplicitAll)
    }
  })

  it('defaults fresh, telemetry-only, and invalid agentsReadFilter controls to unread and persists explicit All', async () => {
    const fresh = createStore()
    expect(fresh.getUI().agentsReadFilter).toBe('unread')
    expect(fresh.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
    fresh.updateUI({ agentsReadFilter: 'all' })
    await fresh.flushAsync()
    await closeTestStores()
    expect(createStore().getUI().agentsReadFilter).toBe('all')
    await closeTestStores()

    await initializeNewOrcaProfileState('created', undefined, testState.dir)
    expect(
      readPersistedState(getOrcaProfileDataFile('created', testState.dir), 'created').ui
    ).toMatchObject({
      agentsReadFilter: 'unread',
      _agentsReadFilterDefaultedToUnread: true
    })

    writeDataFile({ settings: { telemetry: { enabled: false } } })
    const telemetryOnly = createStore()
    expect(telemetryOnly.getUI().agentsReadFilter).toBe('unread')
    expect(telemetryOnly.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
    telemetryOnly.updateUI({ agentsReadFilter: 'all' })
    await telemetryOnly.flushAsync()
    await closeTestStores()
    expect(createStore().getUI().agentsReadFilter).toBe('all')
    await closeTestStores()

    writeDataFile({
      ...legacyProfile({ theme: 'dark' }),
      ui: {
        agentsReadFilter: 'bogus',
        _agentsReadFilterDefaultedToUnread: true
      }
    })
    expect(createStore().getUI().agentsReadFilter).toBe('unread')
  })

  it('does not stamp an inactive legacy SQLite target during full project transfer and isolates profiles on relaunch', async () => {
    const { profile: sourceProfile } = ensureActiveOrcaProfile(testState.dir)
    const target = await createLocalOrcaProfile({ name: 'Legacy Target' }, testState.dir)
    const sourceRepo = makeRepo({ id: 'repo-1', path: '/tmp/orca-transfer-source' })

    const seedProfileSqlite = (profileId: string, state: unknown) => {
      const authority = new ProfileStateSqliteAuthority(
        getOrcaProfileStateDatabaseFile(profileId, testState.dir),
        profileId
      )
      try {
        authority.writeSerializedState(Buffer.from(JSON.stringify(state)))
      } finally {
        authority.close()
      }
    }

    seedProfileSqlite(sourceProfile.id, {
      ...legacyProfile({ theme: 'dark' }),
      repos: [sourceRepo],
      ui: {
        agentsReadFilter: 'all',
        _agentsReadFilterDefaultedToUnread: true
      }
    })
    seedProfileSqlite(target.profile.id, {
      ...legacyProfile({ theme: 'dark' }),
      ui: {
        agentsReadFilter: 'all',
        activityInboxStatusFilter: 'attention'
      }
    })

    const transferResult = transferOrcaProfileProject(
      {
        mode: 'copy',
        sourceProfileId: sourceProfile.id,
        targetProfileId: target.profile.id,
        repoId: sourceRepo.id
      },
      testState.dir
    )
    expect(transferResult.status).toBe('transferred')

    const targetDataFile = getOrcaProfileDataFile(target.profile.id, testState.dir)
    const rawTargetAfterTransfer = readPersistedState(targetDataFile, target.profile.id)
    expect(rawTargetAfterTransfer.ui._agentsReadFilterDefaultedToUnread).not.toBe(true)
    expect(rawTargetAfterTransfer.ui.agentsReadFilter).toBe('all')

    class TestProfileAuthority extends ProfileStateSqliteAuthority {
      override scheduleBackup(): void {}
    }

    const openProfileStore = (profileId: string) =>
      new Store({
        dataFile: getOrcaProfileDataFile(profileId, testState.dir),
        profileStateAuthority: new TestProfileAuthority(
          getOrcaProfileStateDatabaseFile(profileId, testState.dir),
          profileId
        )
      })

    // First real load of the transferred target still runs its one-time migration to unread.
    const targetStore = openProfileStore(target.profile.id)
    try {
      expect(targetStore.getUI().agentsReadFilter).toBe('unread')
      expect(targetStore.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
      expect(targetStore.getUI().activityInboxStatusFilter).toBe('attention')
      await targetStore.flushAsync()
    } finally {
      await targetStore.freezeWritesAsync()
    }

    // Source profile keeps its own explicit All choice independently.
    const sourceStore = openProfileStore(sourceProfile.id)
    try {
      expect(sourceStore.getUI().agentsReadFilter).toBe('all')
      expect(sourceStore.getUI()._agentsReadFilterDefaultedToUnread).toBe(true)
    } finally {
      await sourceStore.freezeWritesAsync()
    }
  })
})
