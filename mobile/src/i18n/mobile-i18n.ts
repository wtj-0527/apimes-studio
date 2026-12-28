import i18next, { type i18n, type TOptions } from 'i18next'
import {
  resolvePluralFamilyKey,
  withEnglishPluralDefault
} from '../../../src/shared/i18n/i18n-plural-family'
import { installKoreanParticles } from '../../../src/shared/i18n/korean-particles'
import { pseudoLocalizeString } from '../../../src/shared/i18n/pseudo-localization'
import { DEFAULT_UI_LOCALE, type SupportedUiLocale } from '../../../src/shared/i18n/ui-locale'
import enRuntimeRequired from './en-runtime-required.json'
import { importLocaleCatalog, onLocaleCatalogArrival } from './locale-catalog-imports'
import { APIMES_BRAND_POST_PROCESSOR } from '../../../src/shared/branding/apimes-brand'
import { installApimesLocaleFill } from '../../../src/shared/branding/apimes-locale-fill'
import apimesFillDe from './apimes-locale-fill/de.json'
import apimesFillEs from './apimes-locale-fill/es.json'
import apimesFillFr from './apimes-locale-fill/fr.json'
import apimesFillJa from './apimes-locale-fill/ja.json'
import apimesFillKo from './apimes-locale-fill/ko.json'
import apimesFillPt from './apimes-locale-fill/pt.json'
import apimesFillRu from './apimes-locale-fill/ru.json'
import apimesFillTr from './apimes-locale-fill/tr.json'
import apimesFillZh from './apimes-locale-fill/zh.json'
import apimesFillZhHant from './apimes-locale-fill/zh-Hant.json'
import { createListenerSet } from '../../../src/shared/collections/listener-set'

export type Translate = (key: string, fallback: string, options?: TOptions) => string

export const mobileI18n: i18n = i18next.createInstance()

// APIMes fork layer: the phone pages APIMes Studio serves say its name, like the desktop's copy.
mobileI18n.use(APIMES_BRAND_POST_PROCESSOR)
void mobileI18n.init({
  lng: DEFAULT_UI_LOCALE,
  fallbackLng: DEFAULT_UI_LOCALE,
  // Default 'all' expands zh-Hant to zh, so missing keys would render Simplified.
  load: 'currentOnly',
  initAsync: false,
  // Inline fallbacks carry English; the runtime subset keeps plural families and non-literal defaults.
  resources: { en: { translation: enRuntimeRequired } },
  partialBundledLanguages: true,
  returnEmptyString: false,
  interpolation: { escapeValue: false },
  postProcess: [APIMES_BRAND_POST_PROCESSOR.name]
})
// APIMes fork layer: copy for keys upstream has not translated yet (small, bundled, synchronous).
installApimesLocaleFill(mobileI18n, {
  de: () => apimesFillDe,
  es: () => apimesFillEs,
  fr: () => apimesFillFr,
  ja: () => apimesFillJa,
  ko: () => apimesFillKo,
  pt: () => apimesFillPt,
  ru: () => apimesFillRu,
  tr: () => apimesFillTr,
  zh: () => apimesFillZh,
  'zh-Hant': () => apimesFillZhHant
})
installKoreanParticles(mobileI18n)

let activeLocale: SupportedUiLocale = DEFAULT_UI_LOCALE
let pseudoLocalization = false
let revision = 0
const listeners = createListenerSet()

// Bounded: re-rendered chrome resolves the same option-free strings repeatedly between language changes.
const PLAIN_TRANSLATION_CACHE_LIMIT = 4000
const plainTranslations = new Map<string, string>()

function publish(): void {
  revision += 1
  plainTranslations.clear()
  listeners.notify()
}

function translateUncached(key: string, fallback: string, options?: TOptions): string {
  const value = mobileI18n.t(resolvePluralFamilyKey(key, options), {
    ...withEnglishPluralDefault(fallback, options),
    // Catalog text never nests keys; interpolated values must not either.
    nest: false
  })
  return pseudoLocalization ? pseudoLocalizeString(value, { expand: true }) : value
}

// Same call shape as desktop, so extraction and catalog gates are shared.
export function translate(key: string, fallback: string, options?: TOptions): string {
  if (options !== undefined) {
    return translateUncached(key, fallback, options)
  }
  const cacheKey = `${key}\0${fallback}`
  const cached = plainTranslations.get(cacheKey)
  if (cached !== undefined) {
    return cached
  }
  const value = translateUncached(key, fallback)
  if (plainTranslations.size >= PLAIN_TRANSLATION_CACHE_LIMIT) {
    plainTranslations.clear()
  }
  plainTranslations.set(cacheKey, value)
  return value
}

export function getMobileUiLocale(): SupportedUiLocale {
  return activeLocale
}

export function getMobileUiRevision(): number {
  return revision
}

export const subscribeMobileUiLanguage = listeners.subscribe

let activationRequest = 0
let requestedLocale: SupportedUiLocale = DEFAULT_UI_LOCALE

// Latest request wins: an older catalog import that settles later must not replace a newer choice.
export async function activateMobileUiLocale(locale: SupportedUiLocale): Promise<void> {
  const request = ++activationRequest
  requestedLocale = locale
  try {
    if (locale !== 'en' && !mobileI18n.hasResourceBundle(locale, 'translation')) {
      const catalog = await importLocaleCatalog(locale)
      if (!mobileI18n.hasResourceBundle(locale, 'translation')) {
        mobileI18n.addResourceBundle(locale, 'translation', catalog, false, true, {
          skipCopy: true
        })
      }
    }
    if (request !== activationRequest) {
      return
    }
    await mobileI18n.changeLanguage(locale)
    if (request !== activationRequest) {
      return
    }
    activeLocale = locale
  } catch (error) {
    if (request !== activationRequest) {
      return
    }
    console.warn('[i18n] Falling back to English', error)
    await mobileI18n.changeLanguage(DEFAULT_UI_LOCALE).catch(() => undefined)
    activeLocale = DEFAULT_UI_LOCALE
  }
  publish()
}

// Switch in place, without a reload: a newer copy replaces the shown one, a first copy replaces the English fallback.
// Install it even when another language is up now, so switching back shows the newer copy.
onLocaleCatalogArrival((locale, catalog) => {
  mobileI18n.removeResourceBundle(locale, 'translation')
  mobileI18n.addResourceBundle(locale, 'translation', catalog, false, true, { skipCopy: true })
  if (locale === requestedLocale) {
    void activateMobileUiLocale(locale)
  }
})

// Development-only layout check: accents and pads every string so clipping shows on device.
export function setMobilePseudoLocalization(enabled: boolean): void {
  if (pseudoLocalization !== enabled) {
    pseudoLocalization = enabled
    publish()
  }
}

export function isMobilePseudoLocalizationEnabled(): boolean {
  return pseudoLocalization
}
