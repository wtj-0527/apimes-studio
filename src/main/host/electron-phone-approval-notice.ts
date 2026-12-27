// APIMes: tells the person at this computer that a phone is waiting to be allowed. The answer itself is
// only taken in the app window.
import { BrowserWindow, Notification } from 'electron'
import type { PhoneApproval } from '../../shared/apimes/phone-confirm'
import { translateMain } from '../i18n/main-i18n'
import { retainNotificationUntilRelease } from '../ipc/notifications/native-notification-lifecycle'
import {
  closeDesktopNotification,
  showDesktopNotification
} from '../notifications/desktop-notification'

const shown = new Map<string, () => void>()

function notify({ phoneName, digits }: PhoneApproval): () => void {
  const notification = new Notification({
    title: translateMain('phoneApproval.title', 'Allow this phone to connect?'),
    body: phoneName
      ? translateMain('phoneApproval.body', '{{phone}} · {{digits}}', { phone: phoneName, digits })
      : digits
  })
  const click = (): void => {
    void import('../startup/main-window/main-window-actions').then(({ focusExistingWindow }) =>
      focusExistingWindow()
    )
  }
  const release = retainNotificationUntilRelease(notification)
  notification.on('click', click)
  notification.once('failed', release)
  void showDesktopNotification(notification)
  return () => {
    closeDesktopNotification(notification)
    release()
  }
}

export function publishPhoneApprovals(pending: readonly PhoneApproval[]): void {
  for (const [requestId, close] of shown) {
    if (!pending.some((approval) => approval.requestId === requestId)) {
      shown.delete(requestId)
      close()
    }
  }
  for (const approval of pending) {
    if (!shown.has(approval.requestId) && Notification.isSupported()) {
      shown.set(approval.requestId, notify(approval))
    }
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('mobile:phoneApprovalsChanged')
    }
  }
}
