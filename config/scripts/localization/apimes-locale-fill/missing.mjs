// APIMes fork layer: writes the English strings each fill language still lacks (upstream catalog + fill) as
// { "<surface>/<locale>": { key: english } } for translation; apply.mjs merges the result.
// usage: node config/scripts/localization/apimes-locale-fill/missing.mjs [out.json]

import fs from 'node:fs/promises'
import process from 'node:process'
import { resolveLocaleSourceKey } from '../../locale-catalog/locale-plural-forms.mjs'
import { inspectApimesLocaleFill } from '../catalog-validation/verify-apimes-locale-fill.mjs'

const out = process.argv[2] ?? '/tmp/apimes-locale-fill-missing.json'
const todo = {}
let total = 0
for (const result of await inspectApimesLocaleFill(process.cwd())) {
  if (result.missing.length === 0) {
    continue
  }
  todo[`${result.surface}/${result.locale}`] = Object.fromEntries(
    result.missing.map((key) => [
      key,
      result.en.get(resolveLocaleSourceKey(result.en, result.locale, key))
    ])
  )
  total += result.missing.length
}
await fs.writeFile(out, `${JSON.stringify(todo, null, 1)}\n`)
console.log(`[apimes-locale-fill] ${total} strings to translate → ${out}`)
