import { app, globalShortcut } from 'electron'
import { getEffectiveKeybindingsForAction } from '#shared/keybindings/effective'
import type { KeybindingOverrides } from '#shared/keybindings/types'
import { screenshotAccelerator } from '#shared/screenshot/screenshot-accelerator'
import {
  SCREENSHOT_SHORTCUT_STATUS_CHANNEL,
  type ScreenshotShortcutStatus
} from '#shared/screenshot/screenshot-contract'
import { isBackgroundLaunch } from '../activation/foreground-activation-policy'
import { fullAppWindows } from '../app-window-registry'
import { screenshotBlockedReason } from './screenshot-frames'
import { lockScreenshotChord } from './screenshot-shortcut-lock'

type Held = { accelerator: string; release: () => void }

let held: Held[] = []
let status: ScreenshotShortcutStatus = 'off'
let queue = Promise.resolve()

export function screenshotShortcutStatus(): ScreenshotShortcutStatus {
  return status
}

function setStatus(next: ScreenshotShortcutStatus): void {
  if (status === next) {
    return
  }
  status = next
  for (const { window } of fullAppWindows()) {
    window.webContents.send(SCREENSHOT_SHORTCUT_STATUS_CHANNEL, next)
  }
}

function releaseAll(): void {
  for (const { accelerator, release } of held.splice(0)) {
    globalShortcut.unregister(accelerator)
    release()
  }
}

async function hold(accelerator: string, onPress: () => void): Promise<Held | null> {
  // Windows and X11 refuse a chord that is already registered; only macOS shares it.
  const release = process.platform === 'darwin' ? await lockScreenshotChord(accelerator) : () => {}
  if (!release) {
    return null
  }
  let registered = false
  try {
    registered = globalShortcut.register(accelerator, onPress)
  } catch {
    // Electron throws for a chord it can't parse.
  }
  if (!registered) {
    release()
    return null
  }
  return { accelerator, release }
}

async function apply(bindings: readonly string[], onPress: () => void): Promise<void> {
  if (isBackgroundLaunch() || screenshotBlockedReason() === 'unsupported') {
    releaseAll()
    setStatus('unavailable')
    return
  }
  const accelerators = bindings.map((binding) => screenshotAccelerator(binding, process.platform))
  const wanted = [...new Set(accelerators.filter((entry) => entry !== null))]
  const unchanged =
    held.length === wanted.length && held.every((entry) => wanted.includes(entry.accelerator))
  if (!unchanged) {
    releaseAll()
  }
  const missing = wanted.filter((entry) => !held.some(({ accelerator }) => accelerator === entry))
  for (const accelerator of missing) {
    const next = await hold(accelerator, onPress)
    if (next) {
      held.push(next)
    }
  }
  setStatus(
    bindings.length === 0
      ? 'off'
      : accelerators.includes(null)
        ? 'invalid'
        : held.length < wanted.length
          ? 'taken'
          : 'active'
  )
}

/** Keeps the system-wide chord on what Settings says; `refresh` after any keybinding change. */
export function installScreenshotShortcut(
  getOverrides: () => KeybindingOverrides | undefined,
  onPress: () => void
): { refresh: () => void } {
  let quitting = false
  const refresh = (): void => {
    // One at a time, so an older chord can't be registered after a newer one.
    queue = queue
      .then(() =>
        quitting
          ? undefined
          : apply(
              getEffectiveKeybindingsForAction('chat.screenshot', process.platform, getOverrides()),
              onPress
            )
      )
      .catch((error: unknown) => {
        console.error('[screenshot] Could not update the system-wide shortcut:', error)
        setStatus('taken')
      })
  }
  // Another app or APIMes copy may have let the chord go since it was refused.
  app.on('browser-window-focus', () => {
    if (status === 'taken') {
      refresh()
    }
  })
  app.once('will-quit', () => {
    quitting = true
    releaseAll()
  })
  refresh()
  return { refresh }
}
