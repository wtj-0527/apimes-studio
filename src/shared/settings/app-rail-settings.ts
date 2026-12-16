export type AppRailSettings = {
  /** Experimental: icon-only app rail left of the workspace list for switching between Orca destinations. */
  experimentalAppRail?: boolean
  appRailSettingsSource?: 'default' | 'manual' | 'migrated'
  /** One-shot guard for turning the rail and Activity Center off for everyone who never chose them. */
  appRailDefaultedOffForAllUsers?: boolean
  /** App rail slides off-screen and peeks back on left-edge hover or keyboard focus, like the macOS Dock's auto-hide. */
  appRailAutoHide?: boolean
  /** Experimental: Activity Center inbox on the app rail for agents and bots needing attention; requires experimentalAppRail. */
  experimentalActivityCenter?: boolean
}

/** Turns both switches off once unless the user chose them; 'migrated' keeps older #204 builds from re-enabling them. */
export function migrateAppRailSettings(
  saved: Record<string, unknown> = {}
): AppRailSettings | undefined {
  if (saved.appRailDefaultedOffForAllUsers === true) {
    return
  }
  if (saved.appRailSettingsSource === 'manual') {
    return { appRailDefaultedOffForAllUsers: true }
  }
  return {
    appRailDefaultedOffForAllUsers: true,
    appRailSettingsSource: 'migrated',
    experimentalAppRail: false,
    experimentalActivityCenter: false
  }
}
