import { BrowserWindow, Notification } from 'electron'
import {
  COMPUTER_CONNECTED_CHANNEL,
  type ConnectedComputer
} from '../../../shared/apimes/desktop-remote'
import { readableName } from '../../connector-cloud/connector-places'
import { translateMain } from '../../i18n/main-i18n'
// upward-import-ok: the phone approval notice shares this helper from the same place.
import { retainNotificationUntilRelease } from '../../ipc/notifications/native-notification-lifecycle'
import { showDesktopNotification } from '../../notifications/desktop-notification'
import type { Grant } from './desktop-api'

/** Tells whoever is at this computer that another one connected without anyone allowing it here. */
export function announceComputer({ grantId, name }: Grant): void {
  const computer: ConnectedComputer = { id: grantId, name: readableName(name) }
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
  for (const window of windows) {
    window.webContents.send(COMPUTER_CONNECTED_CHANNEL, computer)
  }
  if (windows.some((window) => window.isFocused()) || !Notification.isSupported()) {
    return
  }
  const notification = new Notification({
    title: translateMain('computerConnected.title', '{{name}} connected to this computer', {
      name: computer.name || translateMain('computerConnected.unnamed', 'A computer with no name')
    }),
    body: translateMain(
      'computerConnected.body',
      'It is signed in to your account and can use this computer’s files and terminal. To stop it, open Settings → Remote Hosts.'
    )
  })
  const release = retainNotificationUntilRelease(notification)
  notification.on('click', () => {
    void import('../../startup/main-window/main-window-actions').then(({ focusExistingWindow }) =>
      focusExistingWindow()
    )
  })
  notification.once('failed', release)
  void showDesktopNotification(notification)
}
