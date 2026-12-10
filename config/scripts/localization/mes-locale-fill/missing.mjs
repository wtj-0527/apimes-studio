// Mes fork layer: writes the English strings Chinese still lacks (upstream catalog + fill) as
// { "<surface>/<locale>": { key: english } } for translation; apply.mjs merges the result.
// usage: node config/scripts/localization/mes-locale-fill/missing.mjs [out.json]

import fs from 'node:fs/promises'
import process from 'node:process'
import { inspectMesLocaleFill } from '../catalog-validation/verify-mes-locale-fill.mjs'

const out = process.argv[2] ?? '/tmp/mes-locale-fill-missing.json'
const todo = {}
let total = 0
for (const result of await inspectMesLocaleFill(process.cwd())) {
  if (result.missing.length === 0) {
    continue
  }
  todo[`${result.surface}/${result.locale}`] = Object.fromEntries(
    result.missing.map((key) => [key, result.en.get(key)])
  )
  total += result.missing.length
}
await fs.writeFile(out, `${JSON.stringify(todo, null, 1)}\n`)
console.log(`[mes-locale-fill] ${total} strings to translate → ${out}`)
