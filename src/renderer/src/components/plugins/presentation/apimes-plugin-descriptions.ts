import { useEffect, useState } from 'react'
import { useIntlLocale } from '@/i18n/use-translate'
import { normalizeSupportedUiLocale } from '../../../../../shared/i18n/ui-locale'
import { bytesToHex } from '../../../../../shared/hashing/orca-hook-content-hash'
import { sha256 } from '../../../../../shared/hashing/sha256'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import type { PluginListEntry } from '../list/plugin-list-entries'

type Descriptions = Record<string, { description: { sha256: string; text: string } }>
const loaders = {
  zh: async (): Promise<Descriptions> => (await import('./descriptions/zh.json')).default,
  'zh-Hant': async (): Promise<Descriptions> =>
    (await import('./descriptions/zh-Hant.json')).default
}

export function usePluginDescriptions(): Descriptions | undefined {
  const locale = normalizeSupportedUiLocale(useIntlLocale())
  const language = isApimesForkActive() && (locale === 'zh' || locale === 'zh-Hant') ? locale : null
  const [loaded, setLoaded] = useState<{ language: string; data: Descriptions }>()
  useEffect(() => {
    if (!language) {
      return
    }
    let active = true
    void loaders[language]()
      .then((data) => {
        if (active) {
          setLoaded({ language, data })
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [language])
  return loaded?.language === language ? loaded.data : undefined
}

export function pluginDescription(
  data: Descriptions | undefined,
  pluginKey: string,
  original: string
): string {
  const translation = data?.[pluginKey]?.description
  if (!translation || !original) {
    return original
  }
  return translation.sha256 === bytesToHex(sha256(new TextEncoder().encode(original)))
    ? translation.text
    : original
}

export function localizeDescriptions(
  entries: PluginListEntry[],
  data: Descriptions | undefined
): PluginListEntry[] {
  if (!data) {
    return entries
  }
  return entries.map((entry) => {
    if (!entry.description) {
      return entry
    }
    const text = pluginDescription(data, entry.pluginKey, entry.description)
    return text === entry.description
      ? entry
      : { ...entry, description: text, originalDescription: entry.description }
  })
}
