// APIMes fork layer: every English UI string must have Chinese copy, either in the upstream catalog
// or in the fork's fill catalog (src/shared/branding/apimes-locale-fill.ts explains the layering).
// Fails on keys missing from both, fill entries English no longer has, and placeholder drift.
// `--fix` drops fill entries that upstream has since translated or removed.
// After an upstream sync: `node config/scripts/localization/apimes-locale-fill/missing.mjs` lists the
// keys to translate, `apply.mjs` merges the translations into the fill catalogs.

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

export const APIMES_FILL_LOCALES = ['zh', 'zh-Hant']

export const APIMES_FILL_SURFACES = [
  {
    name: 'desktop',
    locales: path.join('src', 'renderer', 'src', 'i18n', 'locales'),
    fill: path.join('src', 'shared', 'branding', 'apimes-locale-fill')
  },
  {
    name: 'mobile',
    locales: path.join('mobile', 'src', 'i18n', 'locales'),
    fill: path.join('mobile', 'src', 'i18n', 'apimes-locale-fill')
  }
]

const PLURAL_SUFFIX = /^(.*)_(zero|one|two|few|many|other)$/
const MARKS = /\{\{[^}]+\}\}|<\/?\d+\/?>/g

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

function marks(value) {
  return [...(value.match(MARKS) ?? [])].sort().join('|')
}

/** English keys a locale needs: plural forms only for the categories that locale uses. */
export function requiredKeys(enEntries, locale) {
  const categories = new Set(new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
  return [...enEntries.keys()].filter((key) => {
    const plural = PLURAL_SUFFIX.exec(key)
    return !plural || categories.has(plural[2])
  })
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
    for (const locale of APIMES_FILL_LOCALES) {
      const catalog = flatten(await readJson(path.join(root, surface.locales, `${locale}.json`)))
      const fillPath = path.join(root, surface.fill, `${locale}.json`)
      const fill = flatten(await readJson(fillPath))
      const missing = requiredKeys(en, locale).filter((key) => !catalog.has(key) && !fill.has(key))
      const stale = [...fill.keys()].filter((key) => !en.has(key))
      const redundant = [...fill.keys()].filter((key) => en.has(key) && catalog.has(key))
      const drift = [...fill.entries()]
        .filter(([key, value]) => en.has(key) && marks(en.get(key)) !== marks(value))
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
      { kind: 'untranslated (add to the fill catalog)', keys: result.missing },
      { kind: 'no longer in English (run with --fix)', keys: result.stale },
      { kind: 'placeholders differ from English', keys: result.drift }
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
      '[apimes-locale-fill] Translate with config/scripts/localization/apimes-locale-fill/missing.mjs + apply.mjs.'
    )
    return 1
  }
  console.log(
    '[apimes-locale-fill] Chinese (zh, zh-Hant) covers every English string on desktop and mobile.'
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main())
}
