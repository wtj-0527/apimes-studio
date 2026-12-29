import { nativeChatComposerScopeDestination } from '@/store/native-chat/mounted-composers/native-chat-composer-destination'
import { showScreenshotNotice } from './screenshot-notice'
import { getScreenshotBridge } from './screenshots-available'

/** Runs one capture and attaches it to the draft it was started from, never to another chat. */
export async function captureScreenshotForChat(scopeKey: string): Promise<void> {
  const result = await getScreenshotBridge()
    ?.capture()
    .catch(() => ({ status: 'failed' }) as const)
  if (!result || result.status === 'busy') {
    return
  }
  const composer = nativeChatComposerScopeDestination(scopeKey)
  if (result.status === 'captured') {
    if (!composer?.attachScreenshot?.(result.png)) {
      showScreenshotNotice('failed')
    }
    if (!result.copied) {
      showScreenshotNotice('copy-failed')
    }
  } else if (result.status !== 'cancelled') {
    showScreenshotNotice(result.status)
  }
  composer?.focus()
}
