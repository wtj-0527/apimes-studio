import { redactKagiSessionToken } from './navigation/browser-url'
import { APIMES_STUDIO_BROWSER_BLANK_URL } from './browser-blank-page'

export function getBrowserDisplayTitle(title: string | null | undefined, url: string): string {
  if (
    url === 'about:blank' ||
    url === APIMES_STUDIO_BROWSER_BLANK_URL ||
    title === 'about:blank' ||
    title === APIMES_STUDIO_BROWSER_BLANK_URL
  ) {
    return 'New Tab'
  }
  return redactKagiSessionToken(title || url) || 'New Tab'
}
