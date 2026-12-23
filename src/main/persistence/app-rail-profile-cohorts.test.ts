import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  closeTestStores,
  createSqliteTestStore,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'
import { initializeNewOrcaProfileState } from '../orca-profiles/storage/new-profile-state'
import { getOrcaProfileDataFile } from '../orca-profiles/profile-storage-paths'
import { Store } from './loading-store/store'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('app rail profile cohorts', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'apimes-rail-cohorts-'))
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

  it('preserves new profile defaults and opt-outs for the app rail and Activity Center across restarts', async () => {
    const store = createStore()
    const newProfileDefaults = {
      experimentalAppRail: false,
      experimentalActivityCenter: false,
      showPluginsButton: true,
      skillsPageAvailable: false,
      showMobileButton: false
    }
    expect(store.getSettings()).toMatchObject(newProfileDefaults)
    await store.flushAsync()
    await closeTestStores()

    const reopened = createStore()
    expect(reopened.getSettings()).toMatchObject(newProfileDefaults)
    reopened.updateSettings({ experimentalAppRail: true, experimentalActivityCenter: true })
    reopened.updateSettings({ experimentalActivityCenter: false, showPluginsButton: false })
    await reopened.flushAsync()
    await closeTestStores()

    const afterActivityOff = createStore()
    expect(afterActivityOff.getSettings()).toMatchObject({
      experimentalAppRail: true,
      showPluginsButton: false,
      experimentalActivityCenter: false
    })
    afterActivityOff.updateSettings({ experimentalAppRail: true, experimentalActivityCenter: true })
    await afterActivityOff.flushAsync()
    await closeTestStores()

    for (let run = 0; run < 2; run++) {
      expect(createStore().getSettings()).toMatchObject({
        appRailSettingsSource: 'manual',
        experimentalAppRail: true,
        experimentalActivityCenter: true
      })
      await closeTestStores()
    }
  })

  it('starts App rail and Activity Center off for a profile created before its first load, through that load', async () => {
    await initializeNewOrcaProfileState('persistence-test', undefined, testState.dir)
    const createdFile = getOrcaProfileDataFile('persistence-test', testState.dir)
    expect(readPersistedState(createdFile).settings).toMatchObject({
      experimentalAppRail: false,
      experimentalActivityCenter: false
    })
    for (let run = 0; run < 2; run++) {
      const store = createSqliteTestStore(Store, { dataFile: createdFile })
      expect(store.getSettings()).toMatchObject({
        experimentalAppRail: false,
        experimentalActivityCenter: false
      })
      await store.flushAsync()
      await closeTestStores()
    }
  })

  it('keeps first-session Recent sort, Option as Alt and card choices of a new profile across restart', async () => {
    const store = createStore()
    store.updateUI({ sortBy: 'recent', worktreeCardProperties: ['status', 'unread'] })
    store.updateSettings({ terminalMacOptionAsAlt: 'true' })
    await store.flushAsync()
    await closeTestStores()

    const reopened = createStore()
    expect(reopened.getUI().sortBy).toBe('recent')
    expect(reopened.getUI().worktreeCardProperties).toEqual(['status', 'unread'])
    expect(reopened.getSettings().terminalMacOptionAsAlt).toBe('true')
  })

  it('keeps Activity Center coupled to App rail on settings updates', () => {
    const store = createStore()
    store.updateSettings({ experimentalAppRail: false })
    expect(store.getSettings().experimentalActivityCenter).toBe(false)
    store.updateSettings({ experimentalActivityCenter: true })
    expect(store.getSettings().experimentalActivityCenter).toBe(false)

    store.updateSettings({ experimentalAppRail: true, experimentalActivityCenter: true })
    expect(store.getSettings().experimentalAppRail).toBe(true)
    expect(store.getSettings().experimentalActivityCenter).toBe(true)

    store.updateSettings({ experimentalAppRail: false })
    expect(store.getSettings().experimentalAppRail).toBe(false)
    expect(store.getSettings().experimentalActivityCenter).toBe(false)
  })

  const railAndActivity = (store: Store) => {
    const { experimentalAppRail, experimentalActivityCenter } = store.getSettings()
    return [experimentalAppRail, experimentalActivityCenter]
  }

  it.each([
    ['without a source', {}],
    ['on the default source', { appRailSettingsSource: 'default' }],
    ['turned on by the earlier one-shot migration', { appRailSettingsSource: 'migrated' }]
  ])(
    'turns App rail and Activity Center off once for a profile %s and keeps a later opt-in',
    async (_, source) => {
      writeDataFile(
        legacyProfile({ ...source, experimentalAppRail: true, experimentalActivityCenter: true })
      )
      const first = createStore()
      expect(railAndActivity(first)).toEqual([false, false])
      first.updateSettings({ experimentalAppRail: true, experimentalActivityCenter: true })
      await first.flushAsync()
      await closeTestStores()
      for (let run = 0; run < 2; run++) {
        expect(railAndActivity(createStore())).toEqual([true, true])
        await closeTestStores()
      }
    }
  )

  it('keeps manually chosen switches of an existing profile', async () => {
    for (const [rail, activity] of [
      [true, true],
      [true, false],
      [false, false]
    ]) {
      writeDataFile(
        legacyProfile({
          appRailSettingsSource: 'manual',
          experimentalAppRail: rail,
          experimentalActivityCenter: activity
        })
      )
      expect(railAndActivity(createStore())).toEqual([rail, activity])
      await closeTestStores()
      expect(railAndActivity(createStore())).toEqual([rail, activity])
      await closeTestStores()
    }
  })

  it('does not rerun after a downgrade to a build without the guard and an upgrade back', async () => {
    writeDataFile(
      legacyProfile({
        appRailSettingsSource: 'migrated',
        experimentalAppRail: true,
        experimentalActivityCenter: true
      })
    )
    const upgraded = createStore()
    await upgraded.flushAsync()
    await closeTestStores()
    const migrated = readPersistedState().settings
    expect(migrated).toMatchObject({
      appRailDefaultedOffForAllUsers: true,
      appRailSettingsSource: 'migrated',
      experimentalAppRail: false,
      experimentalActivityCenter: false
    })

    // The older build keeps the guard and the user turns the rail on there.
    writeDataFile(
      legacyProfile({
        ...migrated,
        appRailSettingsSource: 'manual',
        experimentalAppRail: true,
        experimentalActivityCenter: true
      })
    )
    expect(railAndActivity(createStore())).toEqual([true, true])
    await closeTestStores()

    // An older build that drops the guard: an untouched profile stays off, a choice made there stays.
    const { appRailDefaultedOffForAllUsers: _guard, ...withoutGuard } = migrated
    writeDataFile(legacyProfile(withoutGuard))
    expect(railAndActivity(createStore())).toEqual([false, false])
    await closeTestStores()
    writeDataFile(
      legacyProfile({
        ...withoutGuard,
        appRailSettingsSource: 'manual',
        experimentalAppRail: true,
        experimentalActivityCenter: true
      })
    )
    expect(railAndActivity(createStore())).toEqual([true, true])
  })

  it('uses APIMes defaults when only telemetry was saved', () => {
    writeDataFile({
      settings: {
        telemetry: {
          optedIn: true,
          existedBeforeTelemetryRelease: true,
          installId: 'install-1'
        }
      }
    })
    const secondary = createStore()
    expect(railAndActivity(secondary)).toEqual([false, false])
    expect(secondary.getSettings().skillsPageAvailable).toBe(false)
    expect(secondary.getSettings().showPluginsButton).toBe(true)
  })
})
