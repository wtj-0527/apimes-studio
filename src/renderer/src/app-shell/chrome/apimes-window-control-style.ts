import type { WindowControlStyle } from '../../../../shared/app-lifecycle/windows/apimes-window-controls'

/** APIMes: window buttons this window was created with; fixed for its lifetime. */
export function activeWindowControlStyle(): WindowControlStyle {
  try {
    return window.api.platform.get().windowControlStyle ?? 'classic'
  } catch {
    return 'classic'
  }
}
