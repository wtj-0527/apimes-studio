import i18next from 'i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import { installApimesLocaleFill } from './apimes-locale-fill'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

function instance() {
  const i18n = i18next.createInstance()
  void i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    load: 'currentOnly',
    initAsync: false,
    partialBundledLanguages: true,
    resources: { en: { translation: { a: { title: 'Phone paired', body: 'Hi {{name}}' } } } }
  })
  return i18n
}

it('fills only the keys the upstream catalog lacks, and refills a replaced catalog', () => {
  const i18n = instance()
  installApimesLocaleFill(i18n, {
    zh: () => ({ a: { title: '手机已配对', body: '填充 {{name}}' } })
  })
  i18n.addResourceBundle('zh', 'translation', { a: { body: '上游 {{name}}' } }, false, true)
  void i18n.changeLanguage('zh')
  expect(i18n.t('a.title')).toBe('手机已配对')
  expect(i18n.t('a.body', { name: 'Ann' })).toBe('上游 Ann')

  // A newer catalog (or a plugin pack) replaces the bundle: the fill applies again.
  i18n.removeResourceBundle('zh', 'translation')
  i18n.addResourceBundle('zh', 'translation', { a: {} }, false, true)
  expect(i18n.t('a.title')).toBe('手机已配对')
  expect(i18n.t('a.body', { name: 'Ann' })).toBe('填充 Ann')
})

it('waits for an async fill and leaves other locales alone', async () => {
  const i18n = instance()
  installApimesLocaleFill(i18n, {
    'zh-Hant': () => Promise.resolve({ a: { title: '手機已配對' } })
  })
  i18n.addResourceBundle('zh-Hant', 'translation', {}, false, true)
  i18n.addResourceBundle('ja', 'translation', {}, false, true)
  await Promise.resolve()
  await Promise.resolve()
  expect(i18n.getResource('zh-Hant', 'translation', 'a.title')).toBe('手機已配對')
  expect(i18n.getResource('ja', 'translation', 'a.title')).toBeUndefined()
})

it('stays off in upstream test mode', () => {
  setApimesUpstreamTestMode(true)
  const i18n = instance()
  installApimesLocaleFill(i18n, { zh: () => ({ a: { title: '手机已配对' } }) })
  i18n.addResourceBundle('zh', 'translation', {}, false, true)
  expect(i18n.getResource('zh', 'translation', 'a.title')).toBeUndefined()
})

// 王总 12-10: the 「Phone paired」 toast showed English in a Chinese UI; the shipped catalogs
// (upstream zh.json + fill) now say it in Chinese, with the brand renamed.
it('shows the phone-paired toast in Chinese with the shipped catalogs', async () => {
  const { readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { createOrcaI18n } = await import('../i18n/orca-i18n-instance')
  const locales = join(__dirname, '../../renderer/src/i18n/locales')
  const { i18n } = createOrcaI18n({
    englishResources: {},
    loadCatalog: async (language) =>
      JSON.parse(await readFile(join(locales, `${language}.json`), 'utf8'))
  })
  await i18n.changeLanguage('zh')
  const key = 'auto.components.mobile.DesktopPairingNotificationToast'
  // The fill catalog is imported lazily after the upstream catalog arrives.
  await vi.waitFor(() => expect(i18n.exists(`${key}.pairedMobileTitle`)).toBe(true))
  expect(i18n.t(`${key}.pairedMobileTitle`)).toMatch(/[一-鿿]/)
  const body = i18n.t(`${key}.pairedRelayBody`, { deviceName: 'iPhone' })
  expect(body).toMatch(/[一-鿿]/)
  expect(body).toContain('iPhone')
  expect(body).toContain('APIMes')
})
