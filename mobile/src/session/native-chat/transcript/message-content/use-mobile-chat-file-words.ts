import { useContext } from 'react'
import type { ChatFileWords } from '../../../../../../src/shared/chat-files/chat-file-words'
import { intlLocaleFor } from '../../../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { MobileChatViewerAccountContext } from '../messages/MobileNativeChatUserMessageMarks'

/** How this chat names the people who changed its files. */
export function useMobileChatFileWords(): ChatFileWords {
  const t = useMobileTranslation()
  const locale = intlLocaleFor(useMobileUiLocale())
  const viewer = useContext(MobileChatViewerAccountContext)
  return { t, locale, viewer }
}
