// APIMes fork layer: UI copy for keys upstream has not translated yet: Chinese on the desktop, every
// language on the phone.
// Upstream adds English first and localizes in later batches, so every upstream sync brings
// strings that would show in English to a Chinese UI (王总 12-10). The fork keeps its own
// translations in separate fill catalogs and merges them under the upstream catalog when that
// loads: upstream values always win (overwrite off), so a key upstream translates later simply
// stops using the fill. The upstream catalogs stay identical to upstream, so syncs never conflict.
// `pnpm verify:localization-catalogs` fails while such a key is missing from both.

import type { i18n as I18n } from 'i18next'
import { SUPPORTED_UI_LOCALES, type SupportedUiLocale } from '../i18n/ui-locale'
import { isApimesForkActive } from './apimes-fork-mode'

export type ApimesLocaleFill = Record<string, unknown>
type FillLoader = () => ApimesLocaleFill | Promise<ApimesLocaleFill>
export type ApimesLocaleFillLoaders = Partial<Record<Exclude<SupportedUiLocale, 'en'>, FillLoader>>

const NAMESPACE = 'translation'

function isFillLocale(lng: string): lng is keyof ApimesLocaleFillLoaders {
  return lng !== 'en' && SUPPORTED_UI_LOCALES.some((locale) => locale === lng)
}

/**
 * Fills a catalog's missing keys each time it is added (also after a plugin pack or a
 * newer catalog replaced it). Synchronous loaders fill before the add returns.
 */
export function installApimesLocaleFill(i18n: I18n, loaders: ApimesLocaleFillLoaders): void {
  if (!isApimesForkActive()) {
    return
  }
  // Our own addResourceBundle emits 'added' again; this marks the bundle as filled.
  const filled = new Set<string>()
  const apply = (lng: string, fill: ApimesLocaleFill): void => {
    if (i18n.hasResourceBundle(lng, NAMESPACE)) {
      i18n.addResourceBundle(lng, NAMESPACE, fill, true, false)
    }
  }
  i18n.store.on('added', (lng: string, ns: string) => {
    if (ns !== NAMESPACE || !isFillLocale(lng) || filled.has(lng)) {
      return
    }
    const load = loaders[lng]
    if (!load) {
      return
    }
    filled.add(lng)
    const fill = load()
    if (fill instanceof Promise) {
      fill.then(
        (loaded) => apply(lng, loaded),
        () => filled.delete(lng)
      )
    } else {
      apply(lng, fill)
    }
  })
  i18n.store.on('removed', (lng: string, ns: string) => {
    if (ns === NAMESPACE) {
      filled.delete(lng)
    }
  })
}
