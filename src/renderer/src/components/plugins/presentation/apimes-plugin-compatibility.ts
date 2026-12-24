import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import {
  normalizeSupportedUiLocale,
  type SupportedUiLocale
} from '../../../../../shared/i18n/ui-locale'
import { isUpstreamDefaultCatalog } from './apimes-plugin-catalog-name'
import type { PluginListEntry } from '../list/plugin-list-entries'
import platforms from './descriptions/platforms.json'

// Compatibility names the upstream product, so these labels bypass product-name substitution.
const copy = {
  en: ['Compatible with Orca plugins. Install and use them directly.', 'Orca compatible'],
  zh: ['兼容 Orca 插件，可直接安装使用。', '兼容 Orca 插件'],
  'zh-Hant': ['相容 Orca 外掛，可直接安裝使用。', '相容 Orca 外掛'],
  ko: ['Orca 플러그인과 호환됩니다. 바로 설치하여 사용할 수 있습니다.', 'Orca 호환'],
  ja: ['Orca プラグインに対応しています。インストールしてすぐに使えます。', 'Orca 互換'],
  es: [
    'Compatible con los complementos de Orca. Instálalos y úsalos directamente.',
    'Compatible con Orca'
  ],
  fr: [
    'Compatible avec les extensions Orca. Installez-les et utilisez-les directement.',
    'Compatible avec Orca'
  ],
  pt: ['Compatível com plugins do Orca. Instale e use diretamente.', 'Compatível com o Orca'],
  ru: [
    'Поддерживаются плагины Orca. Их можно установить и сразу использовать.',
    'Совместимо с Orca'
  ],
  tr: ['Orca eklentileriyle uyumludur. Hemen kurup kullanabilirsiniz.', 'Orca uyumlu'],
  de: ['Kompatibel mit Orca-Plugins. Direkt installieren und verwenden.', 'Orca-kompatibel']
} satisfies Record<SupportedUiLocale, [string, string]>

export function pluginCompatibilityCopy(locale: string): { subtitle: string; badge: string } {
  const [subtitle, badge] = copy[normalizeSupportedUiLocale(locale)]
  return { subtitle, badge }
}

// The v2 catalog has no platform field. Record explicit author restrictions alongside the translations.
const supported: Record<string, string[]> = platforms
export function supportsPluginPlatform(id: string): boolean {
  const platform = getRendererAppPlatform()
  if (platform === 'win32' && id === 'latentsmurf.frame-grab') {
    return Number(window.api.platform?.get().osRelease.split('.')[2]) >= 22000
  }
  if (
    platform === 'darwin' &&
    (id === 'serpiff.serpiff' || id === 'huynhhuy1401.agent-inspector')
  ) {
    return window.api.platform?.get().arch === 'arm64'
  }
  return supported[id]?.includes(platform) ?? true
}

export function isCompatibleCatalogPlugin(entry: PluginListEntry, version: string | null): boolean {
  const { listing, installed } = entry
  return Boolean(
    version &&
    listing?.release &&
    isUpstreamDefaultCatalog(listing.marketplaceUrl) &&
    !listing.blockedByKillList &&
    !installed?.blockedByKillList &&
    !installed?.error &&
    (!installed || entry.installCountEligible) &&
    supportsPluginPlatform(entry.pluginKey)
  )
}
