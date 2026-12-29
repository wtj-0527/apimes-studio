import { showScreenshotNotice } from '@/lib/screenshot/screenshot-notice'
import { getScreenshotBridge } from '@/lib/screenshot/screenshots-available'
import { nativeChatScreenshotDestination } from '@/store/native-chat/mounted-composers/native-chat-composer-destination'

/** Takes in screenshots made with the system-wide shortcut, when this window has a chat box open. */
export function registerScreenshotIpcBridge(unsubs: (() => void)[]): void {
  const screenshot = getScreenshotBridge()
  if (!screenshot) {
    return
  }
  unsubs.push(
    screenshot.onNotice(showScreenshotNotice),
    screenshot.onOffer((offerId) => {
      const composer = nativeChatScreenshotDestination()
      void screenshot
        .answerOffer(offerId, composer !== null)
        .then((png) => {
          if (!png || !composer) {
            return
          }
          if (!composer.attachScreenshot?.(png)) {
            showScreenshotNotice('failed')
          }
          composer.focus()
        })
        .catch(() => showScreenshotNotice('failed'))
    })
  )
}
