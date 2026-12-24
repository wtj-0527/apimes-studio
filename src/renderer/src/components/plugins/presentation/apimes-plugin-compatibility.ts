import { knownIncompatiblePlugins } from './descriptions/known-incompatible-plugins'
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
  en: ['Compatible with Orca plugins. Most work right after installing.', 'Orca compatible'],
  zh: ['兼容 Orca 插件，多数可直接安装使用。', '兼容 Orca 插件'],
  'zh-Hant': ['相容 Orca 外掛，多數可直接安裝使用。', '相容 Orca 外掛'],
  ko: ['Orca 플러그인과 호환됩니다. 대부분 설치 후 바로 사용할 수 있습니다.', 'Orca 호환'],
  ja: ['Orca プラグインに対応しています。ほとんどはインストール後すぐに使えます。', 'Orca 互換'],
  es: [
    'Compatible con los complementos de Orca. La mayoría funciona nada más instalarse.',
    'Compatible con Orca'
  ],
  fr: [
    'Compatible avec les extensions Orca. La plupart fonctionnent dès l’installation.',
    'Compatible avec Orca'
  ],
  pt: [
    'Compatível com plugins do Orca. A maioria funciona logo após a instalação.',
    'Compatível com o Orca'
  ],
  ru: [
    'Поддерживаются плагины Orca. Большинство работает сразу после установки.',
    'Совместимо с Orca'
  ],
  tr: ['Orca eklentileriyle uyumludur. Çoğu kurulumdan hemen sonra çalışır.', 'Orca uyumlu'],
  de: [
    'Kompatibel mit Orca-Plugins. Die meisten funktionieren direkt nach der Installation.',
    'Orca-kompatibel'
  ]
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
    !knownIncompatiblePlugins.has(entry.pluginKey) &&
    supportsPluginPlatform(entry.pluginKey)
  )
}
