import { Alert } from 'react-native'
import { translate } from '../../i18n/mobile-i18n'
import { openExternalLink } from './external-link'

export async function openLinkWithAlert(url: string): Promise<void> {
  if (!(await openExternalLink(url))) {
    Alert.alert(
      translate('settings.aboutScreen.openLinkFailed', 'Could not open the link. Try again.')
    )
  }
}
