import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getScreenshotBridge } from '@/lib/screenshot/screenshots-available'
import type { ScreenshotShortcutStatus } from '#shared/screenshot/screenshot-contract'

/** Why the system-wide screenshot chord isn't working now; undefined while it is, or is turned off. */
export function useScreenshotShortcutProblem(): string | undefined {
  const t = useTranslate()
  const [status, setStatus] = useState<ScreenshotShortcutStatus>('off')
  useEffect(() => {
    const bridge = getScreenshotBridge()
    if (!bridge) {
      return undefined
    }
    let live = true
    let changed = false
    const stop = bridge.onShortcutStatus((next) => {
      changed = true
      setStatus(next)
    })
    void bridge
      .shortcutStatus()
      .then((next) => {
        // A change that arrived first is newer than this answer.
        if (live && !changed) {
          setStatus(next)
        }
      })
      .catch(() => {})
    return () => {
      live = false
      stop()
    }
  }, [])
  switch (status) {
    case 'taken':
      return t('screenshot.shortcutTaken', 'Already in use. Choose another shortcut.')
    case 'invalid':
      return t(
        'screenshot.shortcutInvalid',
        'This shortcut can’t work outside APIMes Studio. Choose another one.'
      )
    case 'unavailable':
      return t(
        'screenshot.shortcutUnavailable',
        'Screenshots aren’t available in this desktop session.'
      )
    case 'active':
    case 'off':
      return undefined
  }
}
