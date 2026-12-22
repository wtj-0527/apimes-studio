import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync } from 'node:zlib'
import { mobileWebBundleBrotliPath, sha256Hex } from './mobile-web-bundle-manifest.mjs'

const root = fileURLToPath(new URL('../../../..', import.meta.url))
const directory = process.env.APIMES_STUDIO_MOBILE_WEB_DIAGNOSTICS
const indexDir = directory ?? join(root, 'node_modules', '.cache', 'mobile-web')
const indexFile = join(indexDir, 'built.json')
const limit = 8

// esbuild names include transitive hashes. Compare references by the target's source set instead.
export function computeScriptDigests(metafile, outputFiles, renamed) {
  const keys = new Map(
    Object.entries(metafile.outputs).map(([path, output]) => [
      basename(path),
      sha256Hex(JSON.stringify(Object.keys(output.inputs).sort()))
    ])
  )
  const files = new Map(outputFiles.map((file) => [basename(file.path), file.contents]))
  const digests = {}
  // renameOutputsByContent inserts dependencies before their importers.
  for (const [name, output] of renamed) {
    if (!name.endsWith('.js')) {
      continue
    }
    const bytes = files.get(name)
    const normalized = Buffer.from(bytes)
      .toString('utf8')
      .replace(/\/assets\/([\w.-]+)/g, (url, child) =>
        keys.has(child) ? `/assets/${keys.get(child)}` : url
      )
    digests[keys.get(name)] = {
      path: `assets/${output.name}`,
      beforeRename: sha256Hex(bytes),
      normalized: sha256Hex(normalized)
    }
  }
  return digests
}

// The package script builds and verifies in separate processes. Never put the index in out/.
export async function saveBuiltIndex(buildId, scriptDigests) {
  await mkdir(indexDir, { recursive: true })
  await writeFile(indexFile, JSON.stringify({ buildId, scriptDigests }))
}

function logAssetDifferences(builds, key) {
  const assets = new Map()
  for (const build of builds) {
    const path = build.scriptDigests?.[key]?.path
    if (path) {
      assets.set(path, new Map())
    }
  }
  assets.set('index.html', new Map())
  for (const { label, manifest } of builds) {
    for (const { path, contentType, byteLength, sha256 } of manifest.assets) {
      if (!assets.has(path)) {
        assets.set(path, new Map())
      }
      const variants = assets.get(path)
      const detail = `${contentType} ${byteLength} bytes sha256=${sha256}`
      variants.set(detail, (variants.get(detail) ?? '') + label)
    }
  }
  const changed = [...assets].filter(
    ([, variants]) => variants.size && ![...variants.values()].includes('ABC')
  )
  console.error(`[mobile-web] ${changed.length} differing asset paths (A built, B/C fresh)`)
  for (const [path, variants] of changed.slice(0, limit)) {
    for (const [detail, labels] of variants) {
      console.error(`  ${labels} ${path} ${detail}`)
    }
  }
}

async function saveChunk(dir, build, path) {
  const asset = build.manifest.assets.find((item) => item.path === path)
  if (!asset || !/^assets\/[a-f0-9]{16}\.js$/.test(path)) {
    return
  }
  const bytes =
    asset.brotliByteLength === undefined
      ? await readFile(join(build.outDir, path))
      : brotliDecompressSync(await readFile(join(build.outDir, mobileWebBundleBrotliPath(path))))
  if (sha256Hex(bytes) !== asset.sha256) {
    return
  }
  // Never upload a chunk that embeds local paths or build credentials.
  const sensitive = Object.entries(process.env)
    .filter(
      ([name, value]) =>
        /TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY/i.test(name) && value.length >= 8
    )
    .map(([, value]) => value)
  if (
    [root, homedir(), tmpdir(), ...sensitive].some(
      (value) =>
        bytes.includes(value) ||
        bytes.includes(JSON.stringify(value).slice(1, -1)) ||
        bytes.includes(value.replaceAll('\\', '/'))
    )
  ) {
    console.error(`[mobile-web] Withheld ${build.label}.js due to sensitive content`)
    return
  }
  await writeFile(join(dir, `${build.label}.js`), bytes)
}

export async function reportBuildMismatch(built, first, second) {
  const builds = [
    { label: 'A', ...built },
    { label: 'B', ...first },
    { label: 'C', ...second }
  ]
  const index = await readFile(indexFile, 'utf8')
    .then(JSON.parse)
    .catch(() => null)
  if (index?.buildId === built.manifest.buildId) {
    builds[0].scriptDigests = index.scriptDigests
  } else {
    console.error('[mobile-web] A has no matching pre-rename index')
  }
  const indexed = builds.filter((build) => build.scriptDigests)
  const changes = compareScripts(indexed)
  const key = changes[0]?.key
  logAssetDifferences(builds, key)
  logScriptDifferences(indexed, changes)
  if (!directory) {
    return
  }
  const dir = join(directory, 'failure')
  await mkdir(dir, { recursive: true })
  for (const build of builds) {
    await writeFile(join(dir, `${build.label}.json`), JSON.stringify(build.manifest, null, 2))
  }
  for (const build of indexed) {
    const row = build.scriptDigests[key]
    if (row) {
      await saveChunk(dir, build, row.path)
    }
  }
}

function compareScripts(indexed) {
  const keys = new Set(indexed.flatMap((build) => Object.keys(build.scriptDigests)))
  const changes = []
  for (const key of keys) {
    const rows = indexed.map((build) => build.scriptDigests[key])
    if (new Set(rows.map((row) => row?.path)).size === 1) {
      continue
    }
    const kind = rows.includes(undefined)
      ? 'module-set'
      : new Set(rows.map((row) => row.normalized)).size === 1
        ? 'references-only'
        : 'content'
    changes.push({ key, kind })
  }
  return changes.sort(
    (a, b) => Number(a.kind === 'references-only') - Number(b.kind === 'references-only')
  )
}

function logScriptDifferences(indexed, changes) {
  const references = changes.filter((change) => change.kind === 'references-only').length
  console.error(`[mobile-web] direct=${changes.length - references} references-only=${references}`)
  for (const { key, kind } of changes.slice(0, limit)) {
    console.error(`  ${kind} modules=${key}`)
    for (const { label, scriptDigests } of indexed) {
      const row = scriptDigests[key]
      console.error(
        row
          ? `    ${label} ${row.path} beforeRename=${row.beforeRename} normalized=${row.normalized}`
          : `    ${label} absent`
      )
    }
  }
}
