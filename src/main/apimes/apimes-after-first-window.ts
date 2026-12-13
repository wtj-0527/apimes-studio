// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio's startup work after first paint, started beside
// upstream's theme and speech in main-process-ready-runtime.ts.
import { app } from 'electron'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
import type { Store } from '../persistence/loading-store/store'
import { runAfterFirstWindowShown } from '../startup/main-window/first-window-deferral'
import { setApimesUsageReader, setApimesFeedbackStore } from './feedback/apimes-feedback-store'

export function startApimesAfterFirstWindow(store: Store, fallbackMs: number): void {
  if (!isApimesForkActive()) {
    return
  }
  startApimesStoreHeartbeatAfterFirstWindow(store, fallbackMs)
  applyApimesChinaMirrorsAfterFirstWindow(store, fallbackMs)
  applyApimesOpenAtLoginAfterFirstWindow(store, fallbackMs)
  startApimesInstalledBuildRestartAfterFirstWindow(fallbackMs)
  deleteInstalledUpdatePackageAfterFirstWindow(fallbackMs)
}

// The APIMes app heartbeat (admin 「Studio App」 online devices), after first paint; feedback reads
// the APIMes device key from the same store.
function startApimesStoreHeartbeatAfterFirstWindow(store: Store, fallbackMs: number): void {
  setApimesFeedbackStore(store)
  // Before any agent launches: routing saved before the 12-13 rename moves to the current names.
  void import('./apimes/apimes-legacy-routing')
    .then(({ migrateLegacyApimesRouting }) => migrateLegacyApimesRouting(store))
    .catch((error: unknown) => console.warn('[apimes] Could not rename the saved routing:', error))
  setApimesUsageReader(async () => (await import('./apimes/apimes-service')).readApimesUsage(store))
  runAfterFirstWindowShown(() => {
    void import('./apimes/apimes-app-heartbeat-startup')
      .then(({ startApimesStoreHeartbeat }) => startApimesStoreHeartbeat(store))
      .catch((error: unknown) =>
        console.warn('[apimes] Could not start the APIMes heartbeat:', error)
      )
  }, fallbackMs)
}

// Domestic npm/pip/uv mirrors (on unless turned off), after first paint.
function applyApimesChinaMirrorsAfterFirstWindow(store: Store, fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    void import('./mirrors/apimes-china-mirrors')
      .then(({ applyApimesChinaMirrors, apimesChinaMirrorsOn }) =>
        applyApimesChinaMirrors(apimesChinaMirrorsOn(store.getSettings()))
      )
      .catch((error: unknown) => console.warn('[apimes] Could not apply the mirrors:', error))
  }, fallbackMs)
}

// Open at login follows the setting, and is re-registered when on, so a moved or updated app keeps
// starting. Here, not in the settings effects: orcad bundles those and has no login item.
function applyApimesOpenAtLoginAfterFirstWindow(store: Store, fallbackMs: number): void {
  const apply = (on: boolean) =>
    void import('./login-item/apimes-open-at-login')
      .then(({ applyApimesOpenAtLogin }) => applyApimesOpenAtLogin(on))
      .catch((error: unknown) => console.warn('[apimes] Could not apply open at login:', error))
  store.onSettingsChanged((updates, settings) => {
    if ('apimesOpenAtLogin' in updates) {
      apply(settings.apimesOpenAtLogin === true)
    }
  })
  if (store.getSettings().apimesOpenAtLogin === true) {
    runAfterFirstWindowShown(() => apply(true), fallbackMs)
  }
}

// Restart on the new version after a manual deb/rpm or macOS reinstall.
function startApimesInstalledBuildRestartAfterFirstWindow(fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    void import('./updates/installed-build-restart-startup')
      .then(({ startInstalledBuildRestart }) => startInstalledBuildRestart())
      .catch((error: unknown) =>
        console.warn('[apimes] Could not watch the installed build:', error)
      )
  }, fallbackMs)
}

// The update package this version was installed from is no longer needed (100–200 MB).
function deleteInstalledUpdatePackageAfterFirstWindow(fallbackMs: number): void {
  runAfterFirstWindowShown(() => {
    void import('../updater/apimes-installed-update-cleanup')
      .then(({ deleteInstalledUpdatePackage }) =>
        deleteInstalledUpdatePackage(app.getPath('userData'), app.getVersion())
      )
      .catch((error: unknown) =>
        console.warn('[apimes] Could not delete the installed update package:', error)
      )
  }, fallbackMs)
}
