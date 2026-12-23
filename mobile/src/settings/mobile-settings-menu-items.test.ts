import { expect, it } from 'vitest'
import { SUPPORTED_UI_LOCALES, type SupportedUiLocale } from '../../../src/shared/i18n/ui-locale'
import { importLocaleCatalog } from '../i18n/locale-catalog-imports'
import en from '../i18n/locales/en.json'
import { mobileSettingsMenuGroups } from './mobile-settings-menu-items'

it('offers only a neutral feedback label and the public GitHub issue chooser', async () => {
  const titles: Record<SupportedUiLocale, string> = {
    de: 'Feedback senden',
    en: 'Send feedback',
    es: 'Enviar comentarios',
    fr: 'Envoyer un avis',
    ja: 'フィードバックを送信',
    ko: '의견 보내기',
    pt: 'Enviar feedback',
    ru: 'Отправить отзыв',
    tr: 'Geri bildirim gönder',
    zh: '发送反馈',
    'zh-Hant': '傳送意見回饋'
  }
  for (const locale of SUPPORTED_UI_LOCALES) {
    const catalog = locale === 'en' ? en : await importLocaleCatalog(locale)
    expect(catalog, locale).toHaveProperty('settings.feedback', { title: titles[locale] })
  }

  const destinations: string[] = []
  const groups = mobileSettingsMenuGroups({
    push: (route) => destinations.push(route),
    openExternal: (url) => destinations.push(url),
    t: (_, fallback) => fallback
  })
  const feedback = groups.flat().find((item) => item.id === 'feedback')
  expect(feedback?.label).toBe(titles.en)
  feedback?.onPress()
  expect(destinations).toEqual([
    'https://github.com/wtj-0527/apimes-studio-feedback/issues/new/choose'
  ])
})
