export type AppRailSettings = {
  /** Experimental: icon-only app rail left of the workspace list for switching between Orca destinations. */
  experimentalAppRail?: boolean
  appRailSettingsSource?: 'default' | 'manual' | 'migrated'
  /** App rail slides off-screen and peeks back on left-edge hover or keyboard focus, like the macOS Dock's auto-hide. */
  appRailAutoHide?: boolean
  /** Experimental: Activity Center inbox on the app rail for agents and bots needing attention; requires experimentalAppRail. */
  experimentalActivityCenter?: boolean
}

export function migrateAppRailSettings(
  saved: Record<string, unknown> = {}
): AppRailSettings | undefined {
  const source = saved.appRailSettingsSource
  if (source === 'manual' || source === 'default' || source === 'migrated') {
    return
  }
  const rail = saved.experimentalAppRail
  const activity = saved.experimentalActivityCenter
  // Older releases filled missing switches with false, including profiles predating Activity Center.
  const enableBoth =
    (typeof rail !== 'boolean' && typeof activity !== 'boolean') ||
    (rail === false && activity === false)
  return {
    appRailSettingsSource: 'migrated',
    experimentalAppRail: enableBoth || rail === true,
    experimentalActivityCenter: enableBoth || activity === true
  }
}
