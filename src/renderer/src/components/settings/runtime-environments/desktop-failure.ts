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
      return t('desktopAccess.denied', 'The host declined the request. Ask for a new code.')
    case 'duplicate':
      return t('desktopAccess.duplicate', 'This host or its name is already in your list.')
    case 'expired':
    case 'revoked':
    case 'invite_invalid':
      return t('desktopAccess.expired', 'This code is invalid or expired. Generate a new one.')
    case 'invalid_token':
    case 'account_inactive':
    case 'invalid_proof':
    case 'forbidden':
      return t('desktopAccess.identity', 'Sign in to the same APIMes account on both computers.')
    case 'studio_plan_required':
      return t('desktopAccess.subscription', 'An active Studio subscription is required.')
    case 'peer_offline':
      return t('desktopAccess.offline', 'Host offline. Retrying automatically.')
    case 'rate_limited':
    case 'relay_daily_limit':
      return t('desktopAccess.limit', 'Limit reached. Try again later.')
    case 'desktop_video_congested':
      return t('desktopAccess.video', 'Relay bandwidth is too low to display the page.')
    default:
      return t('desktopAccess.network', 'Connection unavailable. Check your network and try again.')
  }
}
