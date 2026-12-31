import { useContext } from 'react'
import type { ChatFileWords } from '../../../../../../src/shared/native-chat/chat-files/chat-file-words'
import { intlLocaleFor } from '../../../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { MobileNativeChatBotIdentityContext } from '../../mobile-native-chat-bot-identity'
import { MobileChatViewerAccountContext } from '../messages/MobileNativeChatUserMessageMarks'

/** How this chat names the people who changed its files. */
export function useMobileChatFileWords(): ChatFileWords {
  const t = useMobileTranslation()
  const locale = intlLocaleFor(useMobileUiLocale())
  const viewer = useContext(MobileChatViewerAccountContext)
  const agentName = useContext(MobileNativeChatBotIdentityContext)?.name
  return { t, locale, viewer, agentName }
}
