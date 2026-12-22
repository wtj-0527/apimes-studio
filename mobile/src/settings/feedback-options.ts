import {
  APIMES_FEEDBACK_REPO_URL,
  APIMES_TICKETS_URL
} from '../../../src/shared/apimes/apimes-studio-downloads'
import type { Translate } from '../i18n/mobile-i18n'

export function feedbackOptions(t: Translate) {
  return [
    {
      id: 'ticket',
      url: APIMES_TICKETS_URL,
      label: t('settings.feedback.ticket', 'Submit ticket (private)'),
      hint: t(
        'settings.feedback.privateHint',
        'Sign in to apimes.com to submit a ticket and read replies. Only you and the APIMes team can see it. Use it for billing, account issues or logs.'
      )
    },
    {
      id: 'public',
      url: APIMES_FEEDBACK_REPO_URL,
      label: t('settings.feedback.public', 'Public feedback on GitHub'),
      hint: t(
        'settings.feedback.publicHint',
        'Visible to everyone. For feature ideas and public issues. Requires a GitHub account. Never post keys, account details or other sensitive information.'
      )
    }
  ]
}
