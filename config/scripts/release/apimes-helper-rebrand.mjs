// APIMes Studio release step (APIMes fork layer, docs/apimes/FORK.md): renames the macOS helper apps
// and their identifiers in the checked-out tree right before `pnpm run build:release`, so the
// shipped helpers never carry Orca's names while upstream source (and PR CI) keeps them.
//
// Every rewrite is a whole, unique token, applied to every file that mentions it, so build
// scripts, packaging config, Swift sources and the runtime lookups stay consistent.
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

export const HELPER_RENAMES = [
  ['com.stablyai.orca', 'com.apimes.studio'],
  ['Orca Computer Use', 'APIMes Studio Computer Use'],
  ['Orca Menu Bar', 'APIMes Studio Menu Bar'],
  // The terminal and agent host: Activity Monitor and macOS permission prompts show its name.
  ['Orca Agents', 'APIMes Studio Agents'],
  // The helper executables carry APIMes names in source; this token is left in the tray icons.
  ['orca-menu-bar', 'apimes-studio-menu-bar']
]

// Orca's Developer ID team, which packaging pins when it verifies the signed terminal host. Signed
// APIMes builds (APPLE_TEAM_ID set) pin APIMes' own team instead.
export const UPSTREAM_MAC_TEAM_ID = '6CX3WHS9HZ'

/** The renames for this build: the helper names, plus the signing team when one is configured. */
export function helperRenames(env = process.env) {
  const team = env.APPLE_TEAM_ID?.trim()
  return team ? [...HELPER_RENAMES, [UPSTREAM_MAC_TEAM_ID, team]] : HELPER_RENAMES
}

// Where the helpers are built, packaged and looked up at runtime.
const ROOTS = [
  'config',
  'native/computer-use-macos',
  'native/menu-bar-macos',
  'native/notification-status-macos',
  'src/main',
  'src/shared'
]
// Files outside ROOTS, or not matched by TEXT_FILE, that name a helper: the macOS CLI launcher runs
// Node from the terminal host's bundle.
const EXTRA_FILES = ['resources/darwin/bin/orca']
// Files named with a token (the menu-bar template icons) are renamed too, so the rewritten imports
// still point at them.
const RENAME_ROOTS = [...ROOTS, 'resources']
const TEXT_FILE = /\.(?:[cm]?[jt]sx?|swift|json|plist|sh|ya?ml)$/
const SKIP_DIR = new Set(['node_modules', '.build', 'dist', 'out'])
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/
// Bundled skill text is pinned by released digests; this script must not rewrite its own map.
const SKIP_PATHS = [
  /^src\/main\/skills\//,
  // Its upstream identity is Orca's on purpose: upstream suites run against it.
  /^src\/shared\/branding\/apimes-package-identity\.ts$/,
  /^config\/scripts\/release\/apimes-helper-rebrand\.mjs$/
]
// User-facing copy the computer-use helper shows (permission window, errors): "Orca" inside
// Swift string literals and the Info.plist usage strings its build script writes.
const HELPER_COPY_FILES = [
  /^native\/computer-use-macos\/Sources\/.*\.swift$/,
  /^config\/scripts\/native-build\/macos\/build-computer-macos\.mjs$/
]

function listFiles(root, directory, include = (name) => TEXT_FILE.test(name)) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return SKIP_DIR.has(entry.name) ? [] : listFiles(root, path, include)
    }
    return entry.isFile() && include(entry.name) && !TEST_FILE.test(entry.name)
      ? [relative(root, path).replaceAll('\\', '/')]
      : []
  })
}

function rebrandHelperCopy(text) {
  return text.replace(/"(?:[^"\\\n]|\\.)*"|<string>[^<]*<\/string>/g, (literal) =>
    literal.replace(/\bOrca\b/g, 'APIMes Studio')
  )
}

/** Returns the rewritten text, or the input unchanged when nothing applies. */
export function rebrandText(path, text, renames = HELPER_RENAMES) {
  let next = text
  for (const [from, to] of renames) {
    next = next.split(from).join(to)
  }
  return HELPER_COPY_FILES.some((pattern) => pattern.test(path)) ? rebrandHelperCopy(next) : next
}

function renameTokenFiles(root, write, renames) {
  const renamed = []
  const named = (name) => renames.some(([from]) => name.includes(from))
  for (const top of RENAME_ROOTS) {
    for (const path of listFiles(root, join(root, top), named)) {
      const slash = path.lastIndexOf('/')
      const target = path.slice(0, slash + 1) + rebrandText(path, path.slice(slash + 1), renames)
      renamed.push([path, target])
      if (write) {
        renameSync(join(root, path), join(root, target))
      }
    }
  }
  return renamed
}

/** Rewrites the tree in place; returns per-token hit counts, the changed and the renamed files. */
export function rebrandTree(root, { write = true, renames = HELPER_RENAMES } = {}) {
  const hits = Object.fromEntries(renames.map(([from]) => [from, 0]))
  const changed = []
  const renamed = renameTokenFiles(root, write, renames)
  const paths = [
    ...ROOTS.flatMap((top) => {
      const directory = join(root, top)
      return statSync(directory, { throwIfNoEntry: false }) ? listFiles(root, directory) : []
    }),
    ...EXTRA_FILES.filter((path) => statSync(join(root, path), { throwIfNoEntry: false }))
  ]
  for (const path of paths) {
    if (SKIP_PATHS.some((pattern) => pattern.test(path))) {
      continue
    }
    const text = readFileSync(join(root, path), 'utf8')
    for (const [from] of renames) {
      hits[from] += text.split(from).length - 1
    }
    const next = rebrandText(path, text, renames)
    if (next !== text) {
      changed.push(path)
      if (write) {
        writeFileSync(join(root, path), next)
      }
    }
  }
  return { hits, changed, renamed }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const root = resolve(import.meta.dirname, '../../..')
  const renames = helperRenames()
  const { hits, changed, renamed } = rebrandTree(root, { renames })
  // The helper names are APIMes' in source, so their tokens normally find nothing; this step only
  // catches an upstream sync that brings one back. A signed build must still find Orca's team id,
  // or packaging would verify the terminal host against the wrong team.
  const pinsTeam = renames.some(([from]) => from === UPSTREAM_MAC_TEAM_ID)
  if (pinsTeam && hits[UPSTREAM_MAC_TEAM_ID] === 0) {
    console.error(`helper rebrand: no occurrences of the signing team ${UPSTREAM_MAC_TEAM_ID}`)
    process.exit(1)
  }
  console.log(`helper rebrand: ${changed.length} files rewritten, ${renamed.length} renamed`, hits)
}
