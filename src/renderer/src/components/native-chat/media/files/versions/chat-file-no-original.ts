import type { useTranslate } from '@/i18n/use-translate'

/** Said wherever a chat's file is edited as a copy because the chat never kept what was sent. */
export const chatFileNoOriginalWords = (t: ReturnType<typeof useTranslate>): string =>
  t(
    'components.native-chat.botFile.noOriginal',
    'This chat has no safe copy of the original, so edits are saved as a copy.'
  )
