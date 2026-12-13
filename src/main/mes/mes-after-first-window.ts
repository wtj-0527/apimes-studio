// Mes fork layer (docs/mes/FORK.md): APIMes Studio's startup work after first paint, started beside
// upstream's theme and speech in main-process-ready-runtime.ts.
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'
import type { Store } from '../persistence/loading-store/store'
import { runAfterFirstWindowShown } from '../startup/main-window/first-window-deferral'
import { setMesApimesUsageReader, setMesFeedbackStore } from './feedback/mes-feedback-store'

export function startMesAfterFirstWindow(store: Store, fallbackMs: number): void {
  if (!isMesForkActive()) {
    return
  }
  startMesAppHeartbeatAfterFirstWindow(store, fallbackMs)
  applyMesChinaMirrorsAfterFirstWindow(store, fallbackMs)
  applyMesOpenAtLoginAfterFirstWindow(store, fallbackMs)
  startMesInstalledBuildRestartAfterFirstWindow(fallbackMs)
}

// The APIMes app heartbeat (admin 「Studio App」 online devices), after first paint; feedback reads
// the APIMes device key from the same store.
function startMesAppHeartbeatAfterFirstWindow(store: Store, fallbackMs: number): void {
  setMesFeedbackStore(store)
  setMesApimesUsageReader(async () =>
    (await import('./apimes/apimes-service')).readApimesUsage(store)
  )
  runAfterFirstWindowShown(() => {
    void import('./apimes/apimes-app-heartbeat-startup')
      .then(({ startMesAppHeartbeat }) => startMesAppHeartbeat(store))
      .catch((error: unknown) => console.warn('[mes] Could not start the APIMes heartbeat:', error))
  }, fallbackMs)
}

// Domestic npm/pip/uv mirrors (on unless turned off), after first paint.
function applyMesChinaMirrorsAfterFirstWindow(store: Store, fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    void import('./mirrors/mes-china-mirrors')
      .then(({ applyMesChinaMirrors, mesChinaMirrorsOn }) =>
        applyMesChinaMirrors(mesChinaMirrorsOn(store.getSettings()))
      )
      .catch((error: unknown) => console.warn('[mes] Could not apply the mirrors:', error))
  }, fallbackMs)
}

// Open at login follows the setting, and is re-registered when on, so a moved or updated app keeps
// starting. Here, not in the settings effects: orcad bundles those and has no login item.
function applyMesOpenAtLoginAfterFirstWindow(store: Store, fallbackMs: number): void {
  const apply = (on: boolean) =>
    void import('./login-item/mes-open-at-login')
      .then(({ applyMesOpenAtLogin }) => applyMesOpenAtLogin(on))
      .catch((error: unknown) => console.warn('[mes] Could not apply open at login:', error))
  store.onSettingsChanged((updates, settings) => {
    if ('mesOpenAtLogin' in updates) {
      apply(settings.mesOpenAtLogin === true)
    }
  })
  if (store.getSettings().mesOpenAtLogin === true) {
    runAfterFirstWindowShown(() => apply(true), fallbackMs)
  }
}

// Restart on the new version after a manual deb/rpm or macOS reinstall.
function startMesInstalledBuildRestartAfterFirstWindow(fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    void import('./updates/installed-build-restart-startup')
      .then(({ startInstalledBuildRestart }) => startInstalledBuildRestart())
      .catch((error: unknown) => console.warn('[mes] Could not watch the installed build:', error))
  }, fallbackMs)
}
