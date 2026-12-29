import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { ScreenshotNotice } from '#shared/screenshot/screenshot-contract'

/** Says in the app why a screenshot didn't reach a chat, or where it went instead. */
export function showScreenshotNotice(notice: ScreenshotNotice): void {
  switch (notice) {
    case 'copied':
      toast.message(
        translate(
          'screenshot.copied',
          'Screenshot copied to the clipboard. No chat was open to add it to.'
        )
      )
      return
    case 'copy-failed':
      toast.error(translate('screenshot.copyFailed', 'Couldn’t copy the screenshot. Try again.'))
      return
    case 'permission-needed':
      toast.error(
        translate(
          'screenshot.permissionNeeded',
          'Allow APIMes Studio under System Settings > Privacy & Security > Screen Recording, then reopen the app to take screenshots.'
        ),
        {
          action: {
            label: translate(
              'auto.components.settings.DeveloperPermissionsPane.localNetworkOpenSettings',
              'Open System Settings'
            ),
            onClick: () => void window.api.developerPermissions.openSettings({ id: 'screen' })
          }
        }
      )
      return
    case 'unsupported':
      toast.error(
        translate(
          'screenshot.unsupported',
          'Screenshots aren’t available on Wayland. Sign in with an X11 session to use them.'
        )
      )
      return
    case 'failed':
      toast.error(translate('screenshot.failed', 'Couldn’t take the screenshot. Try again.'))
  }
}
