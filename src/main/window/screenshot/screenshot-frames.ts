import {
  desktopCapturer,
  screen,
  systemPreferences,
  type Display,
  type NativeImage
} from 'electron'
import { isLinuxWaylandSession } from '#shared/app-lifecycle/launch/linux-wayland-session'
import type { ScreenshotFailure } from '#shared/screenshot/screenshot-contract'

export type FrozenDisplay = { display: Display; image: NativeImage }
type PixelSize = { width: number; height: number }

/** Why this computer can't be captured now, before any pixel is read. */
export function screenshotBlockedReason(): ScreenshotFailure | null {
  // The ozone platform is ignored: XWayland windows also read a Wayland desktop as black.
  if (isLinuxWaylandSession({ platform: process.platform, env: process.env })) {
    return 'unsupported'
  }
  // Without permission macOS still answers, with only the wallpaper.
  if (
    process.platform === 'darwin' &&
    systemPreferences.getMediaAccessStatus('screen') !== 'granted'
  ) {
    return 'permission-needed'
  }
  return null
}

/** macOS lists an app under Screen Recording only after it has tried once. */
export function requestScreenRecordingListing(): void {
  void desktopCapturer
    .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
    .catch(() => {})
}

// Panels have even pixel sizes; a DIP size times a fractional scale can land one off, which would resample.
const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)

function physicalSize(display: Display): PixelSize {
  const size =
    process.platform === 'win32'
      ? screen.dipToScreenRect(null, display.bounds)
      : {
          width: display.size.width * display.scaleFactor,
          height: display.size.height * display.scaleFactor
        }
  return { width: even(size.width), height: even(size.height) }
}

/** Every display's current picture at its own pixel size; displays the OS won't hand over are left out. */
export async function freezeDisplays(): Promise<FrozenDisplay[]> {
  const displays = screen.getAllDisplays()
  const bySize = new Map<string, { size: PixelSize; displays: Display[] }>()
  for (const display of displays) {
    const size = physicalSize(display)
    const key = `${size.width}x${size.height}`
    const group = bySize.get(key) ?? { size, displays: [] }
    group.displays.push(display)
    bySize.set(key, group)
  }
  const frozen = await Promise.all(
    Array.from(bySize.values(), async (group) => {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: group.size
      })
      return group.displays.flatMap((display): FrozenDisplay[] => {
        const source =
          sources.find((entry) => entry.display_id === String(display.id)) ??
          (displays.length === 1 && sources.length === 1 ? sources[0] : undefined)
        return source && !source.thumbnail.isEmpty() ? [{ display, image: source.thumbnail }] : []
      })
    })
  )
  return frozen.flat()
}
