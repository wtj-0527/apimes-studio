import {
  isPairedWebClientWindow,
  canUseLinuxTilingWindowMode,
  resolveWindowControlsWidth,
  shouldRenderCustomWindowControls,
  shouldRenderDesktopWindowChrome
} from '@/app-shell/chrome/desktop-window-chrome'
import { activeWindowControlStyle } from '@/app-shell/chrome/apimes-window-control-style'

export const isMac = navigator.userAgent.includes('Mac')
const isWindows = !isMac && navigator.userAgent.includes('Windows')
export const shortcutPlatform: NodeJS.Platform = isMac ? 'darwin' : isWindows ? 'win32' : 'linux'
// Custom chrome belongs to Windows/Linux desktops; paired browser tabs need no window controls.
const windowChrome = {
  platform: shortcutPlatform,
  isWebClient: isPairedWebClientWindow()
}
// APIMes: which window buttons this window was created with (see apimes-window-controls.ts).
export const windowControlStyle = activeWindowControlStyle()
const drawsDesktopChrome =
  shouldRenderDesktopWindowChrome(windowChrome) && windowControlStyle !== 'system'
// APIMes: red/yellow/green buttons drawn on the left in place of the right-hand controls.
export const hasDrawnTrafficLights = drawsDesktopChrome && windowControlStyle === 'mac'
export const hasCustomTitleBar = drawsDesktopChrome
// APIMes: upstream's right-hand minimize/maximize/close buttons ("classic" style), native or drawn.
export const hasRightWindowControls = drawsDesktopChrome && !hasDrawnTrafficLights
export const hasCustomWindowControls =
  shouldRenderCustomWindowControls(windowChrome) && hasRightWindowControls
export const supportsLinuxTilingWindowMode =
  canUseLinuxTilingWindowMode(windowChrome) && hasRightWindowControls

// Offset surfaces by three 46px controls and their 36px titlebar.
export const WINDOW_CONTROLS_WIDTH = hasRightWindowControls
  ? resolveWindowControlsWidth(windowChrome)
  : '0px'
export const WINDOW_CONTROLS_HEIGHT = hasRightWindowControls ? '36px' : '0px'

// Only macOS desktop windows (and APIMes's drawn traffic lights) need left-side traffic-light clearance.
export const hasMacTrafficLights = (isMac && !isPairedWebClientWindow()) || hasDrawnTrafficLights
export const MAC_TRAFFIC_LIGHTS_WIDTH = hasMacTrafficLights ? '80px' : '0px'
