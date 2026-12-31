import { useTranslate, type Translate } from '@/i18n/use-translate'
/** `name`: the other computer of the account that was opened, whose own answers name it. */
export function useDesktopFailure(error?: string, name?: string) {
  const t = useTranslate()
  const opened = name && error ? openFailure(t, error, name) : null
  if (opened) {
    return opened
  }
  switch (error) {
    case undefined:
    case 'open':
    case 'pending':
    case 'approved':
      return ''
    case 'computer_not_found':
      return t(
        'desktopAccess.notFound',
        'This computer wasn’t found, so nothing was removed. Check the list again.'
      )
    case 'storage':
      return t('desktopAccess.storage', 'Unlock secure storage and try again.')
    case 'denied':
      return t('desktopAccess.denied', 'Ask the other computer for a new pairing code.')
    case 'duplicate':
      return t('desktopAccess.duplicate', 'This computer has already been added.')
    case 'different_computer':
      return t(
        'desktopAccess.differentComputer',
        'This code is from a different computer. Copy it on the computer you are re-pairing.'
      )
    case 'expired':
    case 'revoked':
      return t('desktopAccess.expired', 'This pairing code is invalid or expired. Copy a new one.')
    case 'invite_invalid':
      return t(
        'desktopAccess.inviteInvalid',
        'This pairing code is invalid or expired. Copy it again and make sure both computers are signed in to the same account.'
      )
    case 'invalid_token':
    case 'account_inactive':
    case 'invalid_proof':
    case 'forbidden':
      return t('desktopAccess.identity', 'Sign in to the same APIMes account on both computers.')
    case 'studio_plan_required':
      return t('desktopAccess.subscription', 'An active Studio subscription is required.')
    case 'desktop_account_limit':
      return t(
        'desktopAccess.accountLimit',
        'You’ve reached the limit for connected computers. Disconnect one first.'
      )
    case 'peer_offline':
      return t('desktopAccess.offline', 'The other computer is offline. Turn it on and try again.')
    case 'rate_limited':
    case 'relay_daily_limit':
      return t('desktopAccess.limit', 'Limit reached. Try again later.')
    default:
      return t('desktopAccess.network', 'Connection unavailable. Check your network and try again.')
  }
}

function openFailure(t: Translate, error: string, name: string): string | null {
  switch (error) {
    case 'peer_offline':
      return t(
        'desktopAccess.openOffline',
        '{{name}} is offline. Open APIMes Studio on it, then try again.',
        { name }
      )
    case 'computer_outdated':
      return t(
        'desktopAccess.outdated',
        'Update APIMes Studio on {{name}} first, or use a pairing code.',
        { name }
      )
    case 'direct_off':
      return t(
        'desktopAccess.directOff',
        'Direct connections are off on {{name}}. Turn them on there in Settings → Remote Hosts, or use a pairing code.',
        { name }
      )
    case 'computer_removed':
      return t(
        'desktopAccess.removedThere',
        '{{name}} doesn’t let this computer connect directly. Allow it there in Settings → Remote Hosts, or use a pairing code.',
        { name }
      )
    case 'too_many':
      return t('desktopAccess.tooMany', 'Too many tries. Wait 10 minutes, then try again.')
    case 'device_unproven':
    case 'sign_in_again':
      return t(
        'desktopAccess.signInAgainFirst',
        'Sign in again on this computer first, or use a pairing code.'
      )
    case 'host_unproven':
      return t(
        'desktopAccess.signInAgainThere',
        'Sign in to APIMes Studio again on {{name}} first, or use a pairing code.',
        { name }
      )
    case 'trial_needed':
      return t(
        'desktopAccess.trialNeeded',
        'Connecting starts your Studio trial. Click Connect again to go on.'
      )
    case 'desktop_account_limit':
    case 'relay_daily_limit':
    case 'storage':
    case 'invalid_token':
    case 'account_inactive':
      return null
    default:
      return t('desktopAccess.openFailed', 'Couldn’t connect to {{name}}. Try again.', { name })
  }
}
