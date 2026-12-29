import { app, BrowserWindow, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import { APIMES_PRODUCT_NAME } from '#shared/branding/apimes-brand'
import {
  SCREENSHOT_OVERLAY_CANCEL_CHANNEL,
  SCREENSHOT_OVERLAY_CLAIM_CHANNEL,
  SCREENSHOT_OVERLAY_FINISH_CHANNEL,
  SCREENSHOT_OVERLAY_FRAME_CHANNEL,
  SCREENSHOT_OVERLAY_PAINTED_CHANNEL,
  SCREENSHOT_OVERLAY_READY_CHANNEL,
  type ScreenshotOverlayFrame
} from '#shared/screenshot/screenshot-contract'
import type { UiLanguage } from '#shared/i18n/ui-language'
import { mainI18n } from '../../i18n/main-i18n'
import { resolveMainBundleDir } from '../../worker-threads/worker-thread-entry-path'
import { excludeFromWindowMenu } from '../auxiliary-window'
import { desktopRendererHtmlPath } from '../desktop-bundle-paths'
import { copyScreenshot } from './screenshot-clipboard'
import type { FrozenDisplay } from './screenshot-frames'

const PAGE = 'screenshot-overlay.html'
const OPEN_TIMEOUT_MS = 10_000

export type FinishedScreenshot = { png: Uint8Array; copied: boolean }

function createOverlayWindow({ display }: FrozenDisplay): BrowserWindow {
  const mac = process.platform === 'darwin'
  const window = new BrowserWindow({
    ...display.bounds,
    title: APIMES_PRODUCT_NAME,
    // A panel takes keys and input methods without bringing APIMes in front of the user's app.
    ...(mac ? { type: 'panel' } : {}),
    // X11 window managers keep ordinary windows clear of their panels.
    ...(process.platform === 'linux' ? { fullscreen: true } : { fullscreenable: false }),
    show: false,
    frame: false,
    hasShadow: false,
    roundedCorners: false,
    backgroundColor: '#000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    acceptFirstMouse: true,
    enableLargerThanScreen: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      partition: 'screenshot-overlay',
      preload: join(resolveMainBundleDir(__dirname), 'screenshot-overlay-preload.js')
    }
  })
  window.setAlwaysOnTop(true, 'screen-saver')
  excludeFromWindowMenu(window)
  if (mac) {
    window.setHiddenInMissionControl(true)
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
  }
  // Moving between displays of different scale resizes the window once; a second set lands it exactly.
  window.setBounds(display.bounds)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  return window
}

function loadOverlayPage(window: BrowserWindow): Promise<void> {
  return !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${PAGE}`)
    : window.loadFile(desktopRendererHtmlPath(PAGE))
}

function overlayFrame({ display, image }: FrozenDisplay): ScreenshotOverlayFrame {
  const mac = process.platform === 'darwin'
  return {
    ...image.getSize(),
    bgra: image.toBitmap(),
    topInset: mac ? Math.max(0, display.workArea.y - display.bounds.y) : 0,
    dark: nativeTheme.shouldUseDarkColors,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: main's active language is a resolved UI locale.
    language: mainI18n.language as UiLanguage,
    mac
  }
}

function closeOverlays(windows: readonly BrowserWindow[]): void {
  const live = windows.filter((window) => !window.isDestroyed())
  if (process.platform === 'win32') {
    // Closing the active window would raise another APIMes window; blur hands focus to the app behind it.
    const active = live.find((window) => window.isFocused())
    for (const window of live) {
      if (window !== active) {
        window.hide()
      }
    }
    active?.blur()
  }
  for (const window of live) {
    window.destroy()
  }
}

/** Shows each frozen display over the real one until the user finishes or cancels (null). */
export function pickFromFrozenDisplays(
  frozen: readonly FrozenDisplay[],
  signal: AbortSignal
): Promise<FinishedScreenshot | null> {
  const windows: BrowserWindow[] = []
  const cursorDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
  let settle: (
    settled: { finished: FinishedScreenshot | null } | { error: Error }
  ) => void = () => {}
  const cancel = (): void => settle({ finished: null })
  const onMetricsChanged = (_event: unknown, _display: unknown, changed: string[]): void => {
    if (changed.some((metric) => metric !== 'workArea')) {
      cancel()
    }
  }

  const wire = (entry: FrozenDisplay, window: BrowserWindow): void => {
    const contents = window.webContents
    const on = (channel: string, listener: (value: unknown) => void): void => {
      // This window's own channel: no other page can answer for it.
      contents.ipc.on(channel, (event, value: unknown) => {
        if (event.senderFrame === contents.mainFrame) {
          listener(value)
        }
      })
    }
    on(SCREENSHOT_OVERLAY_READY_CHANNEL, () =>
      contents.send(SCREENSHOT_OVERLAY_FRAME_CHANNEL, overlayFrame(entry))
    )
    on(SCREENSHOT_OVERLAY_PAINTED_CHANNEL, () => {
      if (entry.display.id === cursorDisplayId || windows.length === 1) {
        window.show()
      } else {
        window.showInactive()
      }
    })
    on(SCREENSHOT_OVERLAY_CLAIM_CHANNEL, () => {
      for (const other of windows.splice(0)) {
        if (other === window) {
          windows.push(other)
        } else {
          other.off('closed', cancel)
          other.destroy()
        }
      }
      window.focus()
    })
    on(SCREENSHOT_OVERLAY_FINISH_CHANNEL, (png) => {
      if (!(png instanceof Uint8Array)) {
        settle({ error: new Error('Screenshot page sent no image') })
        return
      }
      // Copied before closing, so a paste right after it can't get the old clipboard.
      void copyScreenshot(png).then((copied) => settle({ finished: { png, copied } }))
    })
    on(SCREENSHOT_OVERLAY_CANCEL_CHANNEL, cancel)
    window.on('closed', cancel)
    contents.on('render-process-gone', () =>
      settle({ error: new Error('Screenshot page stopped') })
    )
  }

  return new Promise<FinishedScreenshot | null>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    settle = (settled) => {
      settle = () => {}
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      screen.off('display-added', cancel)
      screen.off('display-removed', cancel)
      screen.off('display-metrics-changed', onMetricsChanged)
      closeOverlays(windows)
      if ('error' in settled) {
        reject(settled.error)
      } else {
        resolve(settled.finished)
      }
    }
    if (signal.aborted) {
      cancel()
      return
    }
    signal.addEventListener('abort', cancel, { once: true })
    screen.on('display-added', cancel)
    screen.on('display-removed', cancel)
    screen.on('display-metrics-changed', onMetricsChanged)
    timer = setTimeout(() => {
      if (!windows.some((window) => window.isVisible())) {
        settle({ error: new Error('Screenshot page did not open') })
      }
    }, OPEN_TIMEOUT_MS)
    for (const entry of frozen) {
      const window = createOverlayWindow(entry)
      windows.push(window)
      wire(entry, window)
      void loadOverlayPage(window).catch((error: unknown) =>
        settle({ error: error instanceof Error ? error : new Error(String(error)) })
      )
    }
  })
}
