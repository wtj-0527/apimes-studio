import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../shared/branding/apimes-fork-mode'
import { getOptInOnlyExperimentVisibility } from '../advanced/experimental-search'
import { generalSupportHeaderAction } from '../general/GeneralSupportSection'
import { getGeneralSupportSearchEntries } from '../general/general-support-search'
import type { SettingsNavigationBuildOptions } from './settings-navigation-build-options'
import { buildSetupSettingsSections } from './settings-navigation-capability-sections'
import { buildRemoteSettingsSections } from './settings-navigation-remote-sections'

const options: SettingsNavigationBuildOptions = {
  sidebarAppearanceInSettings: false,
  isMac: true,
  isWindows: false,
  isLocalWindowsHost: false,
  isWebClient: false,
  botsEnabled: true,
  hostQueuesMessages: true,
  managedBrowserCreationEnabled: true,
  mobileEmulatorCreationEnabled: true,
  showWorkspaceCardLayout: true,
  worktreeCardStyleInSettings: true,
  floatingWorkspaceInSettings: false,
  floatingWorkspaceShortcutsActive: false,
  isDev: false,
  optInOnlyExperiments: getOptInOnlyExperimentVisibility(undefined),
  isLinearConnected: false,
  repos: [],
  bots: []
}

const sectionIds = (): string[] => [
  ...buildSetupSettingsSections(options).map((section) => section.id),
  ...buildRemoteSettingsSections(options, { title: 'Hosts' }).map((section) => section.id)
]

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

it('shows the APIMes cloud account and hides the telemetry controls, which have nothing behind them', () => {
  // The account section signs in to the APIMes account (sharing, phone relay).
  expect(sectionIds()).toContain('orca-account')
  expect(sectionIds()).not.toContain('privacy')
  setApimesUpstreamTestMode(true)
  expect(sectionIds()).toEqual(expect.arrayContaining(['orca-account', 'privacy']))
})

it('omits the Star action from the Updates header', () => {
  expect(generalSupportHeaderAction()).toBeUndefined()
  setApimesUpstreamTestMode(true)
  expect(generalSupportHeaderAction()).toBeDefined()
})

it('keeps Settings search from leading to the hidden star button', () => {
  expect(getGeneralSupportSearchEntries()).toEqual([])
})
