// Mes fork layer (docs/mes/FORK.md): APIMes Studio's own settings, composed into GlobalSettings.
export type MesGlobalSettings = {
  /** Point npm, pip and uv at domestic mirrors (src/main/mes/mirrors); unset = on. */
  mesChinaMirrors?: boolean
}
