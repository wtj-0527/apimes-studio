import type { Translate } from '../../i18n/mobile-i18n'
import type { SignInResult } from '../phone-account'

/** What to say when a sign-in didn't finish; nothing when it did, or the person closed it. */
export function signInProblem(result: SignInResult, t: Translate): string | null {
  switch (result) {
    case 'signed-in':
    case 'cancelled':
      return null
    case 'unreachable':
      return t('account.signIn.unreachable', 'Can’t reach APIMes. Check your internet connection.')
    case 'failed':
      return t('account.signIn.failed', 'Couldn’t sign in. Please try again.')
  }
}
