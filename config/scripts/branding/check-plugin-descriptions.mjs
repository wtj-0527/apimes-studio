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

async function readJson(path) {
  const response = await fetch(`https://raw.githubusercontent.com/${path}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`)
  }
  return response.json()
}

async function readManifest({ source, releases }) {
  const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\.git$/.exec(source.url)?.[1]
  const commit = releases[0].commit
  const parts = source.path ? source.path.split('/') : []
  if (
    !repo ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    parts.some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('Invalid manifest source')
  }
  const path = [repo, commit, ...parts.map(encodeURIComponent), 'orca-plugin.json'].join('/')
  const manifest = await readJson(path)
  if (
    manifest.version !== releases[0].version ||
    typeof manifest.description !== 'string' ||
    !manifest.description.trim()
  ) {
    throw new Error(`Unexpected manifest at ${path}`)
  }
  return manifest.description
}

let count = 0
let missing = 0
let failed = 0
function check(repository, id, field, description) {
  const sha256 = description && createHash('sha256').update(description).digest('hex')
  const updates = {}
  for (const { language, data } of translations) {
    const previous = data[id]?.[field]
    if (!description) {
      if (previous) {
        updates[language] = 'remove'
      }
    } else if (!previous?.text?.trim()) {
      updates[language] = 'new'
    } else if (previous.sha256 !== sha256) {
      updates[language] = 'changed'
    }
  }
  if (Object.keys(updates).length) {
    missing++
    console.log(JSON.stringify({ repository, id, field, updates, description, sha256 }))
  }
}

const manifests = []
await Promise.all(
  ['orca-plugins', 'orca-community-plugins'].map(async (repository) => {
    try {
      const catalog = await readJson(`stablyai/${repository}/main/orca-catalog.json`)
      if (
        catalog.catalogVersion !== 2 ||
        !Array.isArray(catalog.plugins) ||
        !catalog.plugins.length
      ) {
        throw new Error('Unexpected catalog format')
      }
      for (const plugin of catalog.plugins) {
        const { id, description } = plugin
        if (!description) {
          continue
        }
        if (typeof id !== 'string' || typeof description !== 'string') {
          throw new Error('Invalid catalog entry')
        }
        count++
        check(repository, id, 'description', description)
        if (description.length >= 300) {
          manifests.push({ repository, plugin })
        } else {
          check(repository, id, 'fullDescription', null)
        }
      }
    } catch (error) {
      failed++
      console.error(repository, error)
    }
  })
)

const queue = manifests.values()
async function worker() {
  for (const { repository, plugin } of queue) {
    try {
      const full = await readManifest(plugin)
      check(repository, plugin.id, 'fullDescription', full === plugin.description ? null : full)
    } catch (error) {
      failed++
      console.error(repository, plugin.id, error)
    }
  }
}
await Promise.all(Array.from({ length: 16 }, worker))
console.error(
  `${count} descriptions, ${manifests.length} manifests, ${missing} need translation, ${failed} failed`
)
if (missing || failed) {
  process.exitCode = 1
}
