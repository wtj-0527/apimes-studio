import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { Translate } from '@/i18n/use-translate'
import type {
  ApimesDeviceCode,
  ApimesStatus
} from '../../../../shared/apimes/apimes/apimes-agent-routing'
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** The device flow: show the code, open the APIMes page, poll until a decision. Null when cancelled. */
export async function runDeviceLogin(
  signal: AbortSignal,
  t: Translate,
  onCode: (code: ApimesDeviceCode) => void
): Promise<ApimesStatus | null> {
  const code = await window.api.apimes.startDeviceLogin()
  if (signal.aborted) {
    return null
  }
  onCode(code)
  openApimesSignInPage(code.verificationUriComplete)
  let interval = code.interval * 1000
  const deadline = Date.now() + code.expiresIn * 1000
  while (Date.now() < deadline) {
    await wait(interval, signal)
    if (signal.aborted) {
      return null
    }
    const poll = await window.api.apimes.pollDeviceLogin(code.deviceCode)
    if (signal.aborted) {
      return null
    }
    if (poll.state === 'approved') {
      return poll.status
    }
    if (poll.state === 'denied') {
      throw new Error(t('apimes.apimes.denied', 'Sign-in was declined on the APIMes page.'))
    }
    if (poll.state === 'expired') {
      break
    }
    if (poll.state === 'slow_down') {
      interval += 5000
    }
  }
  throw new Error(t('apimes.apimes.expired', 'The sign-in code expired. Start again.'))
}

/** The APIMes sign-in page opens in the system browser, where the user is signed in to APIMes. */
export function openApimesSignInPage(url: string): void {
  openAppHttpLink(url, { destination: 'system', localSource: true })
}
