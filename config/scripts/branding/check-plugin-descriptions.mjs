import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const languages = ['zh', 'zh-Hant']
const directory = new URL(
  '../../../src/renderer/src/components/plugins/presentation/descriptions/',
  import.meta.url
)
const translations = await Promise.all(
  languages.map(async (language) => ({
    language,
    data: JSON.parse(await readFile(new URL(`${language}.json`, directory), 'utf8'))
  }))
)

let count = 0
let missing = 0
for (const repository of ['orca-plugins', 'orca-community-plugins']) {
  const response = await fetch(
    `https://raw.githubusercontent.com/stablyai/${repository}/main/orca-catalog.json`,
    {
      redirect: 'error',
      signal: AbortSignal.timeout(30000)
    }
  )
  if (!response.ok) {
    throw new Error(`${repository}: HTTP ${response.status}`)
  }
  const catalog = await response.json()
  if (catalog.catalogVersion !== 2 || !Array.isArray(catalog.plugins) || !catalog.plugins.length) {
    throw new Error(`Unexpected catalog format for ${repository}`)
  }
  for (const { id, description } of catalog.plugins) {
    if (!description) {
      continue
    }
    if (typeof id !== 'string' || typeof description !== 'string') {
      throw new Error('Invalid catalog entry')
    }
    count++
    const sha256 = createHash('sha256').update(description).digest('hex')
    const updates = {}
    for (const { language, data } of translations) {
      const previous = data[id]?.description
      if (!previous?.text?.trim()) {
        updates[language] = 'new'
      } else if (previous.sha256 !== sha256) {
        updates[language] = 'changed'
      }
    }
    if (Object.keys(updates).length) {
      missing++
      console.log(JSON.stringify({ repository, id, updates, description, sha256 }))
    }
  }
}
console.error(`${count} descriptions, ${missing} need translation`)
if (missing) {
  process.exitCode = 1
}
