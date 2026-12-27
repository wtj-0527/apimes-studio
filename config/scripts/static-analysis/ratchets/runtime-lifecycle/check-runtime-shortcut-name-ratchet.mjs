import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  listChangedFiles,
  readChangedSources,
  resolveComparisonBase
} from '../../../git/pr-diff-base/changed-sources.mjs'

// `runtime.<name>` is a shortcut to `runtime.parts.<part>.<name>` that hides which part does the work. The
// `*_API` lists hold the shortcuts still offered. Counted against the change's base, so there is no list to update.

const UPSTREAM_RECORD = 'docs/apimes/upstream-sync/upstream.json'
const isRuntimeSource = (file) =>
  file.startsWith('src/main/runtime/') && file.endsWith('.ts') && !file.endsWith('.test.ts')
const API_LIST = /\bconst \w+_API\b[^=]*=\s*([[{][\s\S]*?[\]}]) as const/g

function shortcutNames(source) {
  return [...(source ?? '').matchAll(API_LIST)].flatMap(([, list]) =>
    [...list.matchAll(/'(\w+)'/g)].map(([, name]) => name)
  )
}

export function main(root = process.cwd()) {
  const base = resolveComparisonBase(root)
  const changes = readChangedSources(root, base, isRuntimeSource)
  const before = changes.flatMap(({ baseSource }) => shortcutNames(baseSource))
  const after = changes.flatMap(({ source }) => shortcutNames(source))
  const growth = after.length - before.length
  if (growth <= 0) {
    console.log(`runtime-shortcut-name OK — this change removes ${-growth} runtime shortcut names.`)
    return 0
  }
  // An upstream sync brings upstream's own lists, which upstream's gate already judged.
  if (listChangedFiles(root, base).some(({ file }) => file === UPSTREAM_RECORD)) {
    console.log(
      `runtime-shortcut-name OK — an upstream sync brings ${growth} runtime shortcut names.`
    )
    return 0
  }
  const added = after.filter((name) => !before.includes(name))
  console.error(`::error::The number of runtime shortcut names grew by ${growth}. New names: ${added.join(', ')}
Leave them out of the *_API list. Call the part, runtime.parts.<part>.<name>, or give a function that needs
one or two members that part's contract instead of the whole runtime.`)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
