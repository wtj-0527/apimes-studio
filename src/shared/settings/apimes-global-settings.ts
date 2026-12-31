// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio's own settings, composed into GlobalSettings.
export type ApimesGlobalSettings = {
  /** Point npm, pip and uv at domestic mirrors (src/main/apimes/mirrors); unset = on. */
  apimesChinaMirrors?: boolean
  /** Start the app when the user logs in (src/main/apimes/login-item); unset = never touched. */
  apimesOpenAtLogin?: boolean
  /** Let the account's other computers connect here without a pairing code; unset = on. */
  apimesSameAccountComputers?: boolean
}

/** Only unset or true: any other stored value is damage, which lets nobody in. */
export const letsSameAccountIn = (settings: ApimesGlobalSettings): boolean =>
  (settings.apimesSameAccountComputers ?? true) === true
