import { shouldQuitWhenAllWindowsClosed } from '../../startup/quit/window-all-closed-quit-policy'

export type WindowCloseAction = 'allow-confirmed' | 'bypass-gone' | 'request-confirmation'

export type WindowCloseState = {
  /** The renderer already replied to window:close-requested and called close(). */
  windowCloseConfirmed: boolean
  /** webContents emitted render-process-gone (the process is truly gone). */
  rendererProcessGone: boolean
  /** Electron reports the webContents as crashed (isCrashed()). */
  isRendererCrashed: boolean
}

/** Only confirmed or truly gone/crashed renderers bypass save/process guards (#5787/#5144/#5314). Hung-but-live renderers must answer; app quit bounds that wait separately, ordinary close does not. */
export function resolveWindowCloseAction(state: WindowCloseState): WindowCloseAction {
  if (state.windowCloseConfirmed) {
    return 'allow-confirmed'
  }
  if (state.rendererProcessGone || state.isRendererCrashed) {
    return 'bypass-gone'
  }
  return 'request-confirmation'
}

export function shouldAskWindowCloseBehavior(
  platform: NodeJS.Platform,
  settings: { minimizeToTrayOnClose?: boolean; windowCloseBehaviorChosen?: boolean } | undefined,
  tearingDown: boolean,
  context: {
    isServeMode: boolean
    hasOpenedMainWindow: boolean
    mainVisible: boolean
    fullWindows: readonly {
      window: { isVisible(): boolean; isMinimized(): boolean }
      kind: string
    }[]
  }
): boolean {
  return (
    (platform === 'win32' || platform === 'linux') &&
    !tearingDown &&
    !!settings &&
    !settings.minimizeToTrayOnClose &&
    !settings.windowCloseBehaviorChosen &&
    context.mainVisible &&
    shouldQuitWhenAllWindowsClosed({
      platform,
      isQuitting: false,
      isServeMode: context.isServeMode,
      hasOpenedMainWindow: context.hasOpenedMainWindow
    }) &&
    !context.fullWindows.some(
      ({ kind, window }) => kind !== 'main' && (window.isVisible() || window.isMinimized())
    )
  )
}

export function isWindowTeardown(state: {
  quitting: boolean
  installingUpdate: boolean
  sessionEnding: boolean
}): boolean {
  return state.quitting || state.installingUpdate || state.sessionEnding
}
