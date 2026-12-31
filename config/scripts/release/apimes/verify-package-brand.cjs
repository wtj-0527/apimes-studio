const { strict: assert } = require('node:assert')
const { execFileSync } = require('node:child_process')
const { readFileSync, readdirSync } = require('node:fs')
const { basename, join } = require('node:path')
const config = require('../../../apimes-builder.config.cjs')
const {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} = require('../../../../src/shared/node-runtime/node-runtime-pin.ts')
const {
  orcadArtifactFilenames
} = require('../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts')
const {
  orcadStandaloneArtifactFilenames
} = require('../../../../src/shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts.ts')

const {
  bundledBunAotBinaryName,
  bunAotSqliteLibraryPath,
  BUNDLED_BUN_AOT_MAC_SIGN_IGNORE
} = require('../../../bundled-bun-aot-runtime.cjs')
const { packagedProviderExecPath } = require('../../../provider-exec-resources.cjs')

const runtime = bundledBunAotBinaryName('darwin')
assert.equal(runtime, 'apimes-studio-runtime')
const peerPolicy = readFileSync(
  join(
    __dirname,
    '../../../../native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/AgentPeerCommandPolicy.swift'
  ),
  'utf8'
)
assert.equal(peerPolicy.match(/static let bunRuntimeSigningIdentifier = "([^"]+)"/)?.[1], runtime)
assert.equal(bundledBunAotBinaryName('win32'), `${runtime}.exe`)
for (const file of [runtime, bunAotSqliteLibraryPath(runtime)]) {
  assert.ok(
    BUNDLED_BUN_AOT_MAC_SIGN_IGNORE.some((pattern) =>
      new RegExp(pattern).test(`/Contents/Resources/runtime/bun-aot/${file}`)
    ),
    file
  )
}
const updater = readFileSync(require.resolve('electron-updater/out/AppImageUpdater.js'), 'utf8')
assert.ok(
  updater.includes(JSON.stringify(basename(packagedProviderExecPath('resources', 'linux'))))
)
const unexpected = new Set()

/** Vite names everything in these two folders `[name]-[hash].ext`; 8 random characters can spell a name. */
const HASHED_OUTPUT =
  /((?:^|\/)out\/(?:renderer\/assets|main\/chunks)\/[^/]+)-[\w-]{8}(\.\w+(?:\.map)?)$/

function checkPath(name) {
  const parts = name.replaceAll('\\', '/').replace(HASHED_OUTPUT, '$1$2').split('/')
  for (const [i, part] of parts.entries()) {
    if (!/(?:^|[^a-z])orca(?:d)?(?:$|[^a-z])/i.test(part)) {
      continue
    }
    if (part === '@orca' && parts[i - 1] === 'node_modules') {
      continue
    }
    if (
      parts.includes('plugins') &&
      (/^orca(?:-[\w-]+)?\.d\.ts$/.test(part) ||
        /^stablyai\.orca-[\w-]+$/.test(part) ||
        [
          'orca-marketplace.json',
          'orca-plugin.json',
          'orca-test-hooks.mjs',
          'orca-test-register.mjs',
          'orca-testing.mjs',
          'orca-runtime.mjs'
        ].includes(part))
    ) {
      continue
    }
    unexpected.add(name)
    return
  }
}
assert.equal(config.productName, 'APIMes Studio')
assert.equal(config.extraMetadata.author.name, config.productName)
assert.equal(config.extraMetadata.homepage, 'https://apimes.com')
assert.equal(config.nsis.uninstallUrlInfoAbout, config.extraMetadata.homepage)
assert.equal(config.linux.maintainer, config.productName)
const { displayName } = config.extraMetadata
assert.equal(displayName, 'APIMes')
assert.equal(config.win.executableName, config.productName)
assert.equal(config.appId, 'com.apimes.studio')
assert.equal(config.deb.packageName, 'apimes-studio')
assert.equal(config.nsis.shortcutName, displayName)
assert.equal(config.nsis.uninstallDisplayName, displayName)
assert.equal(config.linux.desktop.entry.Name, displayName)
for (const text of [
  config.linux.synopsis,
  config.linux.description,
  config.extraMetadata.description
]) {
  assert.ok(text.startsWith(`${displayName} `) && !text.includes(config.productName), text)
}
assert.doesNotMatch(
  JSON.stringify([
    config.extraMetadata,
    config.nsis.uninstallDisplayName,
    config.linux.description,
    config.linux.desktop,
    config.mac.extendInfo,
    config.win.publisherName
  ]),
  /\borca\b|stablyai/i
)
for (const platform of [config.win, config.mac, config.linux]) {
  checkPath(platform.artifactName || '')
  for (const file of platform.extraResources) {
    checkPath(typeof file === 'string' ? file : (file.to ?? file.from))
  }
}
// PR packages carry no server template and only their own platform, so check every target's names here.
for (const target of [...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS]) {
  const standalone = orcadStandaloneArtifactFilenames(target, [])
  if (target.startsWith('darwin-')) {
    assert.ok(standalone.includes(bunAotSqliteLibraryPath('apimes-studiod')), target)
  }
  for (const file of [...orcadArtifactFilenames(target, []), ...standalone]) {
    checkPath(file)
  }
}
// The macOS and Windows addons are named by node-gyp, not by the builder config.
const native = join(__dirname, '../../../../native')
for (const dir of readdirSync(native)) {
  let gyp
  try {
    gyp = readFileSync(join(native, dir, 'binding.gyp'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      continue
    }
    throw error
  }
  for (const [, name] of gyp.matchAll(/["']target_name["']\s*:\s*["']([^"']+)["']/g)) {
    checkPath(`native/${dir}/${name}.node`)
  }
}
for (const target of process.argv.slice(2)) {
  const files = target.endsWith('.tar.gz')
    ? execFileSync('tar', ['-tzf', target], { encoding: 'utf8', maxBuffer: 2 ** 26 }).split('\n')
    : readdirSync(target, { recursive: true })
  assert.ok(files.length > 1, `${target} is empty`)
  files.forEach(checkPath)
}

if (unexpected.size) {
  throw new Error(
    `Unexpected package names (${unexpected.size}):\n${[...unexpected].sort().join('\n')}`
  )
}
