// APIMes fork layer: merges translations shaped like missing.mjs's output into the fill catalogs.
// Placeholders and <0> tags must match English; existing fill entries are replaced.
// usage: node config/scripts/localization/apimes-locale-fill/apply.mjs translations.json

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import {
  APIMES_FILL_LOCALES,
  APIMES_FILL_SURFACES,
  flatten,
  unflatten
} from '../catalog-validation/verify-apimes-locale-fill.mjs'

const MARKS = /\{\{[^}]+\}\}|<\/?\d+\/?>/g
const marks = (value) => [...(value.match(MARKS) ?? [])].sort().join('|')

const input = process.argv[2]
if (!input) {
  console.error('usage: apply.mjs translations.json')
  process.exit(2)
}
const translations = JSON.parse(await fs.readFile(input, 'utf8'))
for (const [target, entries] of Object.entries(translations)) {
  const [surfaceName, locale] = target.split('/')
  const surface = APIMES_FILL_SURFACES.find((s) => s.name === surfaceName)
  if (!surface || !APIMES_FILL_LOCALES.includes(locale)) {
    throw new Error(`Unknown fill target: ${target}`)
  }
  const en = flatten(JSON.parse(await fs.readFile(path.join(surface.locales, 'en.json'), 'utf8')))
  const fillPath = path.join(surface.fill, `${locale}.json`)
  const fill = flatten(JSON.parse(await fs.readFile(fillPath, 'utf8')))
  let added = 0
  for (const [key, value] of Object.entries(entries)) {
    const english = en.get(key)
    if (english === undefined) {
      throw new Error(`[${target}] ${key} is not in en.json`)
    }
    if (typeof value !== 'string' || marks(value) !== marks(english)) {
      throw new Error(`[${target}] placeholders differ for ${key}: ${JSON.stringify(value)}`)
    }
    fill.set(key, value)
    added += 1
  }
  await fs.writeFile(fillPath, `${JSON.stringify(unflatten(fill), null, 2)}\n`)
  console.log(`[apimes-locale-fill] ${target}: ${added} entries merged`)
}
