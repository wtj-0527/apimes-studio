import type { Translate } from '../../i18n/mobile-i18n'
import type { OpeningComputer } from '../computers/use-open-computer'

/** One line on why a computer didn't open, and what helps. */
export function computerRefusalMessage(
  refusal: NonNullable<OpeningComputer['refusal']>,
  t: Translate
): string {
  switch (refusal) {
    case 'access-off':
      return t(
        'account.open.accessOff',
        'On that computer, open Settings → Mobile and turn on “Let phones signed in to the same account connect”.'
      )
    case 'declined':
      return t('account.open.declined', 'This phone was declined on the computer.')
    case 'no-answer':
      return t(
        'account.open.noAnswer',
        'Nobody tapped Allow on the computer in time. Try again when you’re next to it.'
      )
    case 'phones-full':
      return t(
        'account.open.phonesFull',
        'Your plan’s phone limit is reached. Remove a phone in Settings → Mobile on the computer, then try again.'
      )
    case 'offline':
      return t(
        'account.open.offline',
        'That computer is offline. Open APIMes Studio on it, then try again.'
      )
    case 'company-rule':
      return t('account.open.companyRule', 'Your team doesn’t allow phones on that computer.')
    case 'signed-out':
      return t('account.open.signedOut', 'You were signed out. Sign in again on this phone.')
    case 'unreachable':
      return t('account.signIn.unreachable', 'Can’t reach APIMes. Check your internet connection.')
    case 'failed':
      return t('account.open.failed', 'Couldn’t connect to that computer. Please try again.')
  }
}
