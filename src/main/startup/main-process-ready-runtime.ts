import { readBrowserTabLiveRowFields } from '../browser/guest-lifecycle/manager/browser-tab-live-row-fields'
import { LAYOUT_OWNER_IS_MAIN } from '../../shared/workspace-layout/layout-owner-switch'
import { app, nativeTheme, shell, webContents } from 'electron'
import { performance } from 'node:perf_hooks'
import { initializeSharedCodexServerRollout } from '../codex/app-server/shared-servers/codex-shared-server-rollout'
import type { AgentBrowserBridge } from '../browser/agent-browser/agent-browser-bridge'
import { setAgentBrowserBridgeRef } from '../ipc/browser/browser'
import { browserManager } from '../browser/guest-lifecycle/manager/browser-manager'
import { browserSessionRegistry } from '../browser/sessions/profiles/browser-session-registry'
import { configureBrowserClientPageAutomationRuntime } from '../browser/client-pages/execution/browser-client-page-automation-runtime'
import {
  readLiveProcessMetricDetails,
  startPreGoneCrashSampling
} from '../crash-reporting/process-exits/process-gone-diagnostics'
import {
  setMainMemorySpikeCounts,
  setMainMemorySpikeProcessMetrics
} from '../memory/main-memory-spike-capture'
import { registeredPtyCount } from '../memory/pty-registry'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { recordProcessGoneCrash } from './main-window/main-window-lifecycle-flags'
import { isGpuFallbackCrashCandidate } from '../crash-reporting/recovery/gpu-crash-fallback-decision'
import { mainProcessState as state } from './main-process-state'
import { noteGpuProcessGone } from '../diagnostics/gpu-process-activity'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { initializeMainProcessObservers, startUsageBackend } from './main-process-observers'
import { runAfterFirstWindowShown } from './main-window/first-window-deferral'
import {
  composeDesktopCore,
  type DesktopCoreNative
} from '../core-desktop/desktop-core-composition'
import type { Store } from '../persistence/loading-store/store'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
import {
  setApimesUsageReader,
  setApimesFeedbackStore
} from '../apimes/feedback/apimes-feedback-store'
import type { RuntimeDesktopWindowStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { windowHearsPty } from '../runtime/client/events/window-relay-guard'

function liveBrowserGuest(browserPageId: string): Electron.WebContents | null {
  const id = browserManager.getGuestWebContentsId(browserPageId)
  return id === null ? null : (webContents.fromId(id) ?? null)
}

function getDesktopWindowStatus(): RuntimeDesktopWindowStatus {
  const activation = state.desktopActivationGate
  if (!activation) {
    return 'available'
  }
  const value = activation.getState()
  return value === 'ready' ? 'openable' : value
}

function startProcessCrashObservers(): void {
  setMainMemorySpikeCounts(() => ({
    openChats: getStructuredAgentSessionHost()?.reads.openConversationCount() ?? 0,
    workspaces: Object.keys(state.store?.getAllWorktreeMeta() ?? {}).length,
    projects: state.store?.getRepos().length ?? 0,
    bots: state.store?.getBots().length ?? 0,
    terminals: registeredPtyCount()
  }))
  setMainMemorySpikeProcessMetrics(readLiveProcessMetricDetails)
  // Sample live processes: gone-time metrics omit dead children and already-released memory.
  startPreGoneCrashSampling()
  app.on('child-process-gone', (_event, details) => {
    recordProcessGoneCrash('child', details.type, details.reason, details.exitCode ?? null, {
      name: details.name,
      serviceName: details.serviceName,
      systemErrorCode: details.systemErrorCode,
      type: details.type
    })
    if (details.type === 'GPU' && details.reason !== 'clean-exit') {
      noteGpuProcessGone()
    }
    if (
      isGpuFallbackCrashCandidate({
        platform: process.platform,
        processType: details.type,
        reason: details.reason
      })
    ) {
      const crashedAt = performance.now()
      void state.gpuCrashDiagnostics?.record()
      void import('./gpu-recovery/gpu-lifecycle')
        .then(({ handleGpuChildCrash }) =>
          handleGpuChildCrash(details.reason, details.exitCode ?? null, crashedAt)
        )
        .catch((error: unknown) =>
          console.warn('[gpu] Could not load GPU child crash handler:', error)
        )
    }
  })
}

function startThemeAndSpeech(store: Store, fallbackMs: number): void {
  // Load the dictation model after first paint only when voice dictation is enabled.
  runAfterFirstWindowShown(() => {
    let warmupStarted = false
    const startWarmupOnce = (): void => {
      if (warmupStarted) {
        return
      }
      const voice = store.getSettings().voice
      if (!voice?.enabled || !voice.sttModel) {
        return
      }
      warmupStarted = true
      void import('../speech/speech-model-warmup')
        .then(({ startSpeechModelWarmup }) => {
          app.on('browser-window-focus', startSpeechModelWarmup(store))
        })
        .catch((error: unknown) => {
          warmupStarted = false
          console.warn('[speech] Could not load speech model warmup:', error)
        })
    }
    store.onSettingsChanged((updates) => {
      if ('voice' in updates) {
        startWarmupOnce()
      }
    })
    startWarmupOnce()
  }, fallbackMs)
  runAfterFirstWindowShown(() => {
    void import('../claude/theme-sync/claude-code-theme-sync-schedule')
      .then(({ startClaudeCodeThemeSync }) => {
        startClaudeCodeThemeSync({
          getSettings: () => store.getSettings(),
          onSettingsChanged: (listener) => store.onSettingsChanged(listener),
          systemPrefersDark: () => nativeTheme.shouldUseDarkColors,
          onSystemThemeChanged: (listener) => nativeTheme.on('updated', listener),
          onAppFocused: (listener) => app.on('browser-window-focus', listener),
          userDataPath: app.getPath('userData')
        })
      })
      .catch((error: unknown) =>
        console.warn('[claude] Could not load Claude Code theme sync:', error)
      )
  }, fallbackMs)
  nativeTheme.themeSource = store.getSettings().theme ?? 'system'
}

// APIMes fork layer: the APIMes app heartbeat (admin 「Studio App」 online devices), after first paint;
// feedback reads the APIMes device key from the same store.
function startApimesStoreHeartbeatAfterFirstWindow(store: Store, fallbackMs: number): void {
  if (!isApimesForkActive()) {
    return
  }
  setApimesFeedbackStore(store)
  // Before any agent launches: routing saved before the 12-13 rename moves to the current names.
  void import('../apimes/apimes/apimes-legacy-routing')
    .then(({ migrateLegacyApimesRouting }) => migrateLegacyApimesRouting(store))
    .catch((error: unknown) => console.warn('[apimes] Could not rename the saved routing:', error))
  setApimesUsageReader(async () =>
    (await import('../apimes/apimes/apimes-service')).readApimesUsage(store)
  )
  runAfterFirstWindowShown(() => {
    void import('../apimes/apimes/apimes-app-heartbeat-startup')
      .then(({ startApimesStoreHeartbeat }) => startApimesStoreHeartbeat(store))
      .catch((error: unknown) =>
        console.warn('[apimes] Could not start the APIMes heartbeat:', error)
      )
  }, fallbackMs)
}

// APIMes fork layer: domestic npm/pip/uv mirrors (on unless turned off), after first paint.
function applyApimesChinaMirrorsAfterFirstWindow(store: Store, fallbackMs: number): void {
  if (!isApimesForkActive()) {
    return
  }
  runAfterFirstWindowShown(() => {
    void import('../apimes/mirrors/apimes-china-mirrors')
      .then(({ applyApimesChinaMirrors, apimesChinaMirrorsOn }) =>
        applyApimesChinaMirrors(apimesChinaMirrorsOn(store.getSettings()))
      )
      .catch((error: unknown) => console.warn('[apimes] Could not apply the mirrors:', error))
  }, fallbackMs)
}

// APIMes fork layer: open at login follows the setting, and is re-registered when on, so a moved or
// updated app keeps starting. Here, not in the settings effects: orcad bundles those and has no login item.
function applyApimesOpenAtLoginAfterFirstWindow(store: Store, fallbackMs: number): void {
  if (!isApimesForkActive()) {
    return
  }
  const apply = (on: boolean) =>
    void import('../apimes/login-item/apimes-open-at-login')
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

// APIMes fork layer: restart on the new version after a manual deb/rpm or macOS reinstall.
function startApimesInstalledBuildRestartAfterFirstWindow(fallbackMs: number): void {
  if (!isApimesForkActive()) {
    return
  }
  runAfterFirstWindowShown(() => {
    void import('../apimes/updates/installed-build-restart-startup')
      .then(({ startInstalledBuildRestart }) => startInstalledBuildRestart())
      .catch((error: unknown) =>
        console.warn('[apimes] Could not watch the installed build:', error)
      )
  }, fallbackMs)
}

function desktopCoreNative(store: Store): DesktopCoreNative {
  return {
    isQuitting: () => state.isQuitting,
    isNativeUpdateInstallUnderWay,
    isServeMode: () => state.isServeMode,
    servedOrcaProfileId: () => state.activeOrcaProfile?.profile.id,
    openExternal: (url) => shell.openExternal(url),
    startObservers: () => initializeMainProcessObservers(store),
    getWorkingAgentCount: () => state.agentAwakeService?.getWorkingAgentCount() ?? 0,
    startUsageBackend,
    getDesktopWindowStatus,
    sendTerminalSideEffects: (batch) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed() && windowHearsPty(batch.ptyId)) {
        state.mainWindow.webContents.send('pty:sideEffect', batch)
      }
    },
    attachBrowserHost: (runtime) => {
      browserManager.setBrowserGuestStateChangedListener((worktreeId) => {
        runtime.notifyMobileSessionTabsChanged(worktreeId)
      })
      // Main writes the rows of what it owns, so a window page's live fields reach them from here.
      browserManager.setWindowPageRowChangedListener(
        LAYOUT_OWNER_IS_MAIN ? (worktreeId) => runtime.windowBrowserPageChanged(worktreeId) : null
      )
      runtime.setBrowserTabLiveRowReader((tabId, pageId) =>
        readBrowserTabLiveRowFields(browserManager, liveBrowserGuest, tabId, pageId)
      )
      browserManager.setOffscreenTabOpener(async (request) => {
        const { openOffscreenBrowserPageLink } =
          await import('../runtime/browser/commands/offscreen-browser-page-link')
        return openOffscreenBrowserPageLink(
          (params, caller) => runtime.browserTabCreate(params, caller),
          request
        )
      })
      browserManager.setServerPagePopupPresenter((popup) => {
        void runtime.showServerPagePopupToClient(popup).catch((error: unknown) => {
          console.warn('[browser] could not show a page popup to its client:', error)
        })
      })
      browserSessionRegistry.onProfilesChanged = () => runtime.notifyBrowserProfilesChanged()
    },
    createAgentBrowserBridge: async (onTabsChanged) => {
      const { AgentBrowserBridge: Ctor } =
        await import('../browser/agent-browser/agent-browser-bridge')
      const bridge: AgentBrowserBridge = new Ctor(browserManager, { onTabsChanged })
      state.agentBrowserBridge = bridge
      setAgentBrowserBridgeRef(bridge)
      return bridge
    },
    configureBrowserAutomation: (executeRpc) =>
      configureBrowserClientPageAutomationRuntime({
        browserManager,
        getAgentBrowserBridge: () => state.agentBrowserBridge,
        executeRpc
      }),
    afterFirstWindowShown: runAfterFirstWindowShown,
    startThemeAndSpeech: (fallbackMs) => {
      startThemeAndSpeech(store, fallbackMs)
      startApimesStoreHeartbeatAfterFirstWindow(store, fallbackMs)
      applyApimesChinaMirrorsAfterFirstWindow(store, fallbackMs)
      applyApimesOpenAtLoginAfterFirstWindow(store, fallbackMs)
      startApimesInstalledBuildRestartAfterFirstWindow(fallbackMs)
    },
    startCrashObservers: startProcessCrashObservers
  }
}

export async function initializeReadyRuntimeServices(): Promise<void> {
  const store = state.store
  if (!store) {
    throw new Error('Store must be initialized before ready services')
  }
  const codexRolloutReady = initializeSharedCodexServerRollout(
    app.getVersion(),
    store.getSettings().telemetry?.installId ?? null
  )
  // Renderers fork from zygotes that exist already, so this must land before the first window.
  if (process.platform === 'linux') {
    const { refuseRealtimeSchedulingUnderZeroRtTime } =
      await import('./linux-runtime/linux-realtime-scheduling-guard')
    await refuseRealtimeSchedulingUnderZeroRtTime()
  }
  await codexRolloutReady
  await composeDesktopCore(state.core, {
    store,
    paths: {
      userData: app.getPath('userData'),
      home: app.getPath('home'),
      isPackaged: app.isPackaged
    },
    native: desktopCoreNative(store),
    registerCleanup: (cleanup) => app.once('will-quit', cleanup)
  })
}
