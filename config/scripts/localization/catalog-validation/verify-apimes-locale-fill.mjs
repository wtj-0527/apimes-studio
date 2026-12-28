// APIMes fork layer: every English UI string must have Chinese copy, and on the phone copy in every
// language, either in the upstream catalog or in the fork's fill catalog
// (src/shared/branding/apimes-locale-fill.ts explains the layering).
// Fails on keys missing from both, fill entries English no longer has, and placeholder or tag drift.
// `--fix` drops fill entries that upstream has since translated or removed.
// After an upstream sync: `node config/scripts/localization/apimes-locale-fill/missing.mjs` lists the
// keys to translate, `apply.mjs` merges the translations into the fill catalogs.

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  interpolationVariablesMatch,
  resolveLocaleSourceKey
} from '../../locale-catalog/locale-plural-forms.mjs'

export const APIMES_FILL_SURFACES = [
  {
    name: 'desktop',
    languages: ['zh', 'zh-Hant'],
    locales: path.join('src', 'renderer', 'src', 'i18n', 'locales'),
    fill: path.join('src', 'shared', 'branding', 'apimes-locale-fill')
  },
  {
    name: 'mobile',
    languages: ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'tr', 'zh', 'zh-Hant'],
    locales: path.join('mobile', 'src', 'i18n', 'locales'),
    fill: path.join('mobile', 'src', 'i18n', 'apimes-locale-fill')
  }
]

const PLURAL_SUFFIX = /^(.*)_(zero|one|two|few|many|other)$/
// Opening tags count only when closed: `<question>` in a command hint is copy.
const TAGS = /<(\w+)>(?=[\s\S]*<\/\1>)|<\/\w+>|<\w+\/>/g
const VARIABLES = /\{\{[^}]+\}\}/g

export function flatten(value, prefix = '', out = new Map()) {
  for (const [key, child] of Object.entries(value ?? {})) {
    const full = prefix ? `${prefix}.${key}` : key
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
      flatten(child, full, out)
    } else if (typeof child === 'string') {
      out.set(full, child)
    }
  }
  return out
}

export function unflatten(entries) {
  const root = {}
  for (const [key, value] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const parts = key.split('.')
    let cursor = root
    for (const part of parts.slice(0, -1)) {
      cursor[part] ??= {}
      cursor = cursor[part]
    }
    cursor[parts.at(-1)] = value
  }
  return root
}

const sorted = (value, pattern) => [...(value.match(pattern) ?? [])].sort()

/** Whether a translation keeps the tags and {{variables}} of the English string it translates. */
export function marksMatch(sourceKey, english, translation) {
  return (
    sorted(english, TAGS).join('|') === sorted(translation, TAGS).join('|') &&
    interpolationVariablesMatch(
      sourceKey,
      sorted(english, VARIABLES),
      sorted(translation, VARIABLES)
    )
  )
}

/** Keys a locale needs: English ones, with plural forms for exactly the categories that locale uses. */
export function requiredKeys(enEntries, locale) {
  const { pluralCategories } = new Intl.PluralRules(locale).resolvedOptions()
  const keys = new Set()
  for (const key of enEntries.keys()) {
    const plural = PLURAL_SUFFIX.exec(key)
    if (!plural) {
      keys.add(key)
    } else if (enEntries.has(`${plural[1]}_other`)) {
      pluralCategories.forEach((category) => keys.add(`${plural[1]}_${category}`))
    } else if (pluralCategories.includes(plural[2])) {
      keys.add(key)
    }
  }
  return [...keys]
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {}
    }
    throw error
  }
}

/** Per surface and locale: keys still English, stale fill keys, placeholder drift, redundant fill. */
export async function inspectApimesLocaleFill(root = process.cwd()) {
  const results = []
  for (const surface of APIMES_FILL_SURFACES) {
    const en = flatten(await readJson(path.join(root, surface.locales, 'en.json')))
    for (const locale of surface.languages) {
      const catalog = flatten(await readJson(path.join(root, surface.locales, `${locale}.json`)))
      const fillPath = path.join(root, surface.fill, `${locale}.json`)
      const fill = flatten(await readJson(fillPath))
      const missing = requiredKeys(en, locale).filter((key) => !catalog.has(key) && !fill.has(key))
      const sourceOf = (key) => resolveLocaleSourceKey(en, locale, key)
      const stale = [...fill.keys()].filter((key) => !sourceOf(key))
      const redundant = [...fill.keys()].filter((key) => sourceOf(key) && catalog.has(key))
      // Upstream values win at runtime, so they are the ones to compare where both exist.
      const drift = [...new Map([...fill, ...catalog])]
        .filter(
          ([key, value]) =>
            sourceOf(key) && !marksMatch(sourceOf(key), en.get(sourceOf(key)), value)
        )
        .map(([key]) => key)
      results.push({
        surface: surface.name,
        locale,
        en,
        fill,
        fillPath,
        missing,
        stale,
        redundant,
        drift
      })
    }
  }
  return results
}

export async function main(root = process.cwd(), argv = process.argv.slice(2)) {
  const fix = argv.includes('--fix')
  let failed = false
  for (const result of await inspectApimesLocaleFill(root)) {
    const label = `${result.surface} ${result.locale}`
    if (fix && (result.stale.length > 0 || result.redundant.length > 0)) {
      const drop = new Set([...result.stale, ...result.redundant])
      const kept = [...result.fill].filter(([key]) => !drop.has(key))
      await fs.writeFile(result.fillPath, `${JSON.stringify(unflatten(kept), null, 2)}\n`)
      console.log(
        `[apimes-locale-fill] ${label}: dropped ${drop.size} fill entries upstream now covers or removed.`
      )
      result.stale = []
    }
    for (const { kind, keys } of [
      { kind: 'untranslated (shown in English)', keys: result.missing },
      { kind: 'no longer in English (run with --fix)', keys: result.stale },
      { kind: 'placeholders or tags differ from English', keys: result.drift }
    ]) {
      if (keys.length > 0) {
        failed = true
        console.error(`[apimes-locale-fill] ${label}: ${keys.length} ${kind}:`)
        console.error(
          keys
            .slice(0, 20)
            .map((key) => `  - ${key}`)
            .join('\n')
        )
      }
    }
  }
  if (failed) {
    console.error(
      '[apimes-locale-fill] A new feature translates its own keys in locales/*.json. After an upstream sync use config/scripts/localization/apimes-locale-fill/missing.mjs + apply.mjs.'
    )
    return 1
  }
  console.log(
    '[apimes-locale-fill] Every English string is covered: Chinese on desktop, every language on mobile.'
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main())
}
