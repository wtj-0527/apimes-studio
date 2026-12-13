// APIMes fork layer: the names this app wrote before its own layer was renamed from "Mes" to
// APIMes (12-13). Installs from before still hold them in saved settings, so loading renames them
// once. This file is the only place the old spellings live.
import type { GlobalSettings } from '../settings/global-settings-types'

/** Agent launch-environment variables signing in wrote: old → new (apimes-agent-routing.ts and
 *  apimes-openclaude-model.ts own the new names). */
export const LEGACY_APIMES_LAUNCH_ENV: Readonly<Record<string, string>> = {
  MES_APIMES_KEY: 'APIMES_KEY',
  MES_APIMES_MODEL: 'APIMES_MODEL'
}

/** Codex's `-c model_provider=…` id in the saved Codex arguments. */
export const LEGACY_CODEX_PROVIDER_ID = 'mes_apimes'

/** Saved settings keys from before the rename. */
type LegacySettings = { mesChinaMirrors?: boolean; mesOpenAtLogin?: boolean }

/** `settings` with each old key's value under its new name (a value saved under the new name wins)
 *  and the old keys gone. */
export function withApimesSettingsRenamed(
  settings: (Partial<GlobalSettings> & LegacySettings) | undefined
): Partial<GlobalSettings> | undefined {
  if (!settings) {
    return settings
  }
  const { mesChinaMirrors, mesOpenAtLogin, ...rest } = settings
  const chinaMirrors = rest.apimesChinaMirrors ?? mesChinaMirrors
  const openAtLogin = rest.apimesOpenAtLogin ?? mesOpenAtLogin
  return {
    ...rest,
    ...(chinaMirrors === undefined ? {} : { apimesChinaMirrors: chinaMirrors }),
    ...(openAtLogin === undefined ? {} : { apimesOpenAtLogin: openAtLogin })
  }
}
