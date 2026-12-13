import type { useTranslate } from '@/i18n/use-translate'

type Translate = ReturnType<typeof useTranslate>

/** Names a Token Plan window the way the APIMes Token Plan page does; unknown windows keep their id. */
export function apimesWindowLabel(t: Translate, window: string): string {
  switch (window) {
    case '5h':
      return t('apimes.apimes.window.fiveHours', '5 hours')
    case '7d':
      return t('apimes.apimes.window.sevenDays', '7 days')
    case '7d_fable':
      return t('apimes.apimes.window.fable', 'Fable')
    default:
      return window
  }
}
