import { useTranslate } from '@/i18n/use-translate'
export function useDesktopFailure(error?: string) {
  const t = useTranslate()
  switch (error) {
    case undefined:
    case 'open':
    case 'pending':
    case 'approved':
      return ''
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
