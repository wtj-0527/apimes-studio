// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { SETTINGS_STORAGE_KEY, UI_STORAGE_KEY, writeJson } from '../web-storage'
import { createWebSettingsApi } from './web-settings-api'
import { getStoredSettings, writeStoredSettings } from './web-preferences-store'
import {
  WEB_APP_RAIL_COHORT_STORAGE_KEY,
  WEB_DEFAULTS_COHORT_STORAGE_KEY,
  WEB_NEW_MESSAGES_COHORT_STORAGE_KEY
} from './web-defaults-cohort'

let setItemSpy: MockInstance<Storage['setItem']> | null = null

// Why: vi.restoreAllMocks cannot delete a spy from happy-dom's Storage proxy; mockRestore can.
function denyStorageWrites(denied: (key: string) => boolean): void {
  const setItem = window.localStorage.setItem.bind(window.localStorage)
  setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation((key, value) => {
    if (denied(key)) {
      throw new DOMException('Storage is full', 'QuotaExceededError')
    }
    setItem(key, value)
  })
}

describe('web app rail default cohort', () => {
  afterEach(() => {
    setItemSpy?.mockRestore()
    setItemSpy = null
    window.localStorage.clear()
    // Frozen markers drop answers a failed write left in memory.
    for (const key of [
      WEB_DEFAULTS_COHORT_STORAGE_KEY,
      WEB_APP_RAIL_COHORT_STORAGE_KEY,
      WEB_NEW_MESSAGES_COHORT_STORAGE_KEY
    ]) {
      window.localStorage.setItem(key, 'new')
    }
    getStoredSettings()
    window.localStorage.clear()
  })

  it('starts App rail and Activity Center off and the sidebar Mobile item off for a new browser, and keeps a later opt-in', async () => {
    const fresh = getStoredSettings()
    expect(fresh.experimentalAppRail).toBe(false)
    expect(fresh.experimentalActivityCenter).toBe(false)
    expect(fresh.showMobileButton).toBe(false)

    writeStoredSettings({ ...fresh, theme: 'dark' })
    expect(railAndActivity()).toEqual([false, false])

    const { settings } = createWebSettingsApi()
    await settings.set!({ experimentalAppRail: true, experimentalActivityCenter: true })
    expect(getStoredSettings().appRailSettingsSource).toBe('manual')
    expect(railAndActivity()).toEqual([true, true])
    expect(railAndActivity()).toEqual([true, true])
  })

  it('keeps the sidebar Mobile item shown for an existing browser without a saved choice', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }))
    expect(getStoredSettings().showMobileButton).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      showMobileButton: true
    })

    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ theme: 'dark', showMobileButton: false })
    )
    expect(getStoredSettings().showMobileButton).toBe(false)
  })

  it.each([
    ['without a source', {}],
    ['on the default source', { appRailSettingsSource: 'default' }],
    ['turned on by the earlier one-shot migration', { appRailSettingsSource: 'migrated' }]
  ])('turns both switches off once for an existing browser %s', (_, source) => {
    writeJson(SETTINGS_STORAGE_KEY, {
      ...source,
      experimentalAppRail: true,
      experimentalActivityCenter: true
    })
    expect(railAndActivity()).toEqual([false, false])
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      appRailDefaultedOffForAllUsers: true,
      appRailSettingsSource: 'migrated',
      experimentalAppRail: false,
      experimentalActivityCenter: false
    })
  })

  it('keeps manually chosen switches of an existing browser', () => {
    for (const [rail, activity] of [
      [true, true],
      [true, false],
      [false, false]
    ]) {
      writeJson(SETTINGS_STORAGE_KEY, {
        appRailSettingsSource: 'manual',
        experimentalAppRail: rail,
        experimentalActivityCenter: activity
      })
      expect(railAndActivity()).toEqual([rail, activity])
      expect(railAndActivity()).toEqual([rail, activity])
    }
  })

  it('keeps a later opt-in after the migration, across reloads and a downgrade and upgrade', async () => {
    writeJson(SETTINGS_STORAGE_KEY, { experimentalAppRail: true, experimentalActivityCenter: true })
    expect(railAndActivity()).toEqual([false, false])
    const migrated = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')

    // An older build without the guard leaves an untouched browser off.
    const { appRailDefaultedOffForAllUsers: _guard, ...withoutGuard } = migrated
    writeJson(SETTINGS_STORAGE_KEY, withoutGuard)
    expect(railAndActivity()).toEqual([false, false])

    await createWebSettingsApi().settings.set!({
      experimentalAppRail: true,
      experimentalActivityCenter: true
    })
    expect(railAndActivity()).toEqual([true, true])
    // Older build again, now with the user's choice saved there.
    const chosen = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')
    const { appRailDefaultedOffForAllUsers: _chosenGuard, ...chosenWithoutGuard } = chosen
    writeJson(SETTINGS_STORAGE_KEY, chosenWithoutGuard)
    expect(railAndActivity()).toEqual([true, true])
    expect(railAndActivity()).toEqual([true, true])
  })

  it('treats earlier Orca state without saved settings as an existing browser', () => {
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({ sidebarWidth: 280 }))
    const settings = getStoredSettings()
    expect(settings.showMobileButton).toBe(true)
    expect(settings.experimentalAppRail).toBe(false)
    expect(settings.experimentalActivityCenter).toBe(false)
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBe('existing')
  })

  it('treats malformed saved settings as an existing browser', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, 'not json')
    expect(getStoredSettings().showMobileButton).toBe(true)
  })

  it('keeps a fresh browser new after first-run writes to other Orca state', () => {
    expect(getStoredSettings().showMobileButton).toBe(false)
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBe('new')
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({ sidebarWidth: 280 }))
    expect(getStoredSettings().showMobileButton).toBe(false)
  })

  const railAndActivity = () => {
    const { experimentalAppRail, experimentalActivityCenter } = getStoredSettings()
    return [experimentalAppRail, experimentalActivityCenter]
  }

  it('keeps App rail and Activity Center off across repeat reads of a fresh browser', () => {
    expect(railAndActivity()).toEqual([false, false])
    expect(window.localStorage.getItem(WEB_APP_RAIL_COHORT_STORAGE_KEY)).toBe('new')
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBe('new')
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({ sidebarWidth: 280 }))
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }))
    expect(railAndActivity()).toEqual([false, false])
  })

  it.each([
    ['no saved settings', null],
    ['partial saved settings', JSON.stringify({ theme: 'dark' })]
  ])(
    'keeps App rail and Activity Center off for a browser an earlier release froze as new, with %s',
    (_, saved) => {
      window.localStorage.setItem(WEB_DEFAULTS_COHORT_STORAGE_KEY, 'new')
      if (saved) {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, saved)
      }
      expect(railAndActivity()).toEqual([false, false])
      // Its other new-cohort defaults stay as they were.
      expect(getStoredSettings().showMobileButton).toBe(false)
      expect(window.localStorage.getItem(WEB_APP_RAIL_COHORT_STORAGE_KEY)).toBe('existing')
      expect(railAndActivity()).toEqual([false, false])
    }
  )

  it('reads a fresh browser as fresh again when only the App rail cohort write is denied', () => {
    denyStorageWrites((key) => key === WEB_APP_RAIL_COHORT_STORAGE_KEY)
    expect(railAndActivity()).toEqual([false, false])
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBeNull()
    expect(railAndActivity()).toEqual([false, false])
  })

  it.each([
    ['every write', () => true],
    ['only the App rail cohort write', (key: string) => key === WEB_APP_RAIL_COHORT_STORAGE_KEY],
    ['only the earlier cohort write', (key: string) => key === WEB_DEFAULTS_COHORT_STORAGE_KEY]
  ])(
    'keeps a fresh browser fresh when %s is denied and a first-run write lands once storage frees up',
    (_, denied) => {
      denyStorageWrites(denied)
      expect(railAndActivity()).toEqual([false, false])
      expect(getStoredSettings().showMobileButton).toBe(false)
      setItemSpy?.mockRestore()
      setItemSpy = null
      writeJson(UI_STORAGE_KEY, { sidebarWidth: 280 })
      expect(railAndActivity()).toEqual([false, false])
      expect(getStoredSettings().showMobileButton).toBe(false)
      expect(window.localStorage.getItem(WEB_APP_RAIL_COHORT_STORAGE_KEY)).toBe('new')
      expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBe('new')
    }
  )

  it('still reads a fresh browser as new when the cohort write is denied', () => {
    denyStorageWrites(() => true)
    expect(getStoredSettings().showMobileButton).toBe(false)
    expect(railAndActivity()).toEqual([false, false])
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBeNull()
  })

  it('keeps an existing browser shown when every write is denied', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }))
    denyStorageWrites(() => true)
    expect(getStoredSettings().showMobileButton).toBe(true)
    expect(railAndActivity()).toEqual([false, false])
    expect(window.localStorage.getItem(WEB_DEFAULTS_COHORT_STORAGE_KEY)).toBeNull()
  })

  it('returns readable existing settings when the migration write is denied', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }))
    denyStorageWrites(() => true)

    const settings = getStoredSettings()

    expect(settings.theme).toBe('dark')
    expect(settings.experimentalAppRail).toBe(false)
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      theme: 'dark'
    })
  })

  it('returns migrated settings when only the OSC 52 notice write is denied', () => {
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ theme: 'dark', terminalAllowOsc52Clipboard: false })
    )
    denyStorageWrites((key) => key === UI_STORAGE_KEY)

    const settings = getStoredSettings()

    expect(settings.theme).toBe('dark')
    expect(settings.experimentalAppRail).toBe(false)
    expect(window.localStorage.getItem(UI_STORAGE_KEY)).toBeNull()
  })
})
