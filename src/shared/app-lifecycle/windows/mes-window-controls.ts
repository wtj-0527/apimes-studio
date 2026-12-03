// Mes fork layer (see docs/mes/FORK.md). Upstream Orca draws square minimize/maximize/close
// buttons on the right of Windows and Linux windows. Mes draws macOS traffic lights on the left
// by default; like Chrome's "GTK / Classic" choice on Linux, users can switch back to Orca's
// buttons or to the desktop's own title bar. Window chrome is fixed when the window is created,
// so the choice travels to the renderer as a launch argument and a change needs a restart.

/**
 * - `mac`: red/yellow/green buttons drawn on the left (Mes default).
 * - `classic`: upstream Orca's buttons on the right.
 * - `system`: the window manager's own title bar and borders (Linux only).
 */
export type WindowControlStyle = 'mac' | 'classic' | 'system'

export type MesWindowControlSettings = {
  /** Windows/Linux window buttons; creation-time, so changes need a restart. */
  windowControlStyle?: WindowControlStyle
}

const WINDOW_CONTROLS_ARGUMENT_PREFIX = '--mes-window-controls='

export const DEFAULT_WINDOW_CONTROL_STYLE: WindowControlStyle = 'mac'

function isWindowControlStyle(value: unknown): value is WindowControlStyle {
  return value === 'mac' || value === 'classic' || value === 'system'
}

/** macOS keeps its native traffic lights; Windows has no themeable frame to fall back to. */
export function selectableWindowControlStyles(
  platform: NodeJS.Platform
): readonly WindowControlStyle[] {
  if (platform === 'linux') {
    return ['mac', 'classic', 'system']
  }
  if (platform === 'win32') {
    return ['mac', 'classic']
  }
  return []
}

/** The style a window on this platform is created with; null on macOS (native chrome). */
export function resolveWindowControlStyle(
  settings: MesWindowControlSettings | null | undefined,
  platform: NodeJS.Platform
): WindowControlStyle | null {
  const selectable = selectableWindowControlStyles(platform)
  if (selectable.length === 0) {
    return null
  }
  const stored = settings?.windowControlStyle
  return isWindowControlStyle(stored) && selectable.includes(stored)
    ? stored
    : DEFAULT_WINDOW_CONTROL_STYLE
}

export function formatWindowControlsArgument(style: WindowControlStyle): string {
  return `${WINDOW_CONTROLS_ARGUMENT_PREFIX}${style}`
}

/**
 * Read once by the renderer. Without the argument (macOS, secondary windows, the web client)
 * the renderer keeps upstream behavior.
 */
export function parseWindowControlsArgument(argv: readonly string[]): WindowControlStyle {
  const value = argv
    .find((arg) => arg.startsWith(WINDOW_CONTROLS_ARGUMENT_PREFIX))
    ?.slice(WINDOW_CONTROLS_ARGUMENT_PREFIX.length)
  return isWindowControlStyle(value) ? value : 'classic'
}
