// Mes fork layer: Chinese UI copy for keys upstream has not translated yet.
// Upstream adds English first and localizes in later batches, so every upstream sync brings
// strings that would show in English to a Chinese UI (王总 12-10). The fork keeps its own
// translations in separate fill catalogs and merges them under the upstream catalog when that
// loads: upstream values always win (overwrite off), so a key upstream translates later simply
// stops using the fill. The upstream catalogs stay identical to upstream, so syncs never conflict.
// `pnpm verify:localization-catalogs` fails while a Chinese key is missing from both.

import type { i18n as I18n } from 'i18next'
import { isMesForkActive } from './mes-fork-mode'

export const MES_LOCALE_FILL_LOCALES = ['zh', 'zh-Hant'] as const

export type MesLocaleFill = Record<string, unknown>
type FillLoader = () => MesLocaleFill | Promise<MesLocaleFill>
export type MesLocaleFillLoaders = Partial<
  Record<(typeof MES_LOCALE_FILL_LOCALES)[number], FillLoader>
>

const NAMESPACE = 'translation'

function isFillLocale(lng: string): lng is (typeof MES_LOCALE_FILL_LOCALES)[number] {
  return MES_LOCALE_FILL_LOCALES.some((locale) => locale === lng)
}

/**
 * Fills a Chinese catalog's missing keys each time it is added (also after a plugin pack or a
 * newer catalog replaced it). Synchronous loaders fill before the add returns.
 */
export function installMesLocaleFill(i18n: I18n, loaders: MesLocaleFillLoaders): void {
  if (!isMesForkActive()) {
    return
  }
  // Our own addResourceBundle emits 'added' again; this marks the bundle as filled.
  const filled = new Set<string>()
  const apply = (lng: string, fill: MesLocaleFill): void => {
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
