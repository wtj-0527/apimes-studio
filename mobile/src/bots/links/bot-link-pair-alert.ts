import { Alert } from 'react-native'
import type { Translate } from '../../i18n/mobile-i18n'
import { botLinkPublishGeneration } from './pending-bot-link'

/** A link opened on a phone with no paired computer. */
export function askToPairForLink(t: Translate, openPairing: () => void): void {
  // Pair stays valid after this link is cleared, until a newer link is published.
  const generation = botLinkPublishGeneration()
  Alert.alert(
    t('bots.link.pairTitle', 'Pair a computer'),
    t(
      'bots.link.pairRequired',
      'To open this link, pair this phone with a computer, then open the link again.'
    ),
    [
      { text: t('common.cancel', 'Cancel'), style: 'cancel' },
      {
        text: t('bots.link.pairAction', 'Pair a computer'),
        onPress: () => {
          if (botLinkPublishGeneration() === generation) {
            openPairing()
          }
        }
      }
    ]
  )
}
